'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ImageIcon, Pencil, Plus, Trash2 } from 'lucide-react';
import Image from 'next/image';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { MenuTags } from '@/components/menu/menu-tags';
import { isLocalImage } from '@/components/restaurant/cover';
import { EmptyState } from '@/components/states/states';
import { Button } from '@/components/ui/button';
import {
  ConfirmDialog,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
} from '@/components/ui/dialog';
import { Field, describedBy } from '@/components/ui/field';
import { Input, Textarea } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { FilterChip } from '@/components/ui/chip';
import { partnerApi } from '@/lib/api/endpoints';
import type { MenuCategory, MenuItem, PartnerRestaurant } from '@/lib/api/types';
import { applyFieldErrors } from '@/lib/forms';
import { formatMoney, hasCents, toMajor, toMinor } from '@/lib/format/money';
import { cn } from '@/lib/utils';
import { PARTNER_RESTAURANT_KEY, usePartnerRestaurant } from './partner-context';
import { PhotoUpload } from './photo-upload';
import { Page, PageHeader } from '@/components/layout/page';
import { errorMessage } from '@/lib/api/errors';
import { MENU_TAGS, type KnownMenuTag } from '@/components/menu/menu-tags';

type ItemTarget = { categoryId: string; item: MenuItem | null };

/** Categories and dishes: add, rename, reprice, mark sold out, delete. */
export function MenuEditor() {
  const restaurant = usePartnerRestaurant();
  const queryClient = useQueryClient();
  const [newCategory, setNewCategory] = useState('');
  const [itemTarget, setItemTarget] = useState<ItemTarget | null>(null);
  const [deleting, setDeleting] = useState<
    { kind: 'category'; category: MenuCategory } | { kind: 'item'; item: MenuItem } | null
  >(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: PARTNER_RESTAURANT_KEY });

  const addCategory = useMutation({
    mutationFn: (name: string) => partnerApi.createCategory({ name }),
    onSuccess: (category) => {
      setNewCategory('');
      toast.success(`“${category.name}” added`);
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSettled: refresh,
  });

  const toggleAvailable = useMutation({
    mutationFn: ({ item, available }: { item: MenuItem; available: boolean }) =>
      partnerApi.updateItem(item.id, { available }),
    onMutate: ({ item, available }) => {
      queryClient.setQueryData<PartnerRestaurant>(PARTNER_RESTAURANT_KEY, (current) =>
        current
          ? {
              ...current,
              menu: current.menu.map((category) => ({
                ...category,
                items: category.items.map((entry) =>
                  entry.id === item.id ? { ...entry, available } : entry,
                ),
              })),
            }
          : current,
      );
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSettled: refresh,
  });

  const remove = useMutation({
    mutationFn: async (target: NonNullable<typeof deleting>) => {
      if (target.kind === 'category') await partnerApi.deleteCategory(target.category.id);
      else await partnerApi.deleteItem(target.item.id);
    },
    onSuccess: () => {
      setDeleting(null);
      toast('Deleted.');
    },
    onError: (error) => {
      setDeleting(null);
      toast.error(errorMessage(error));
    },
    onSettled: refresh,
  });

  return (
    <Page>
      <PageHeader
        title="Menu"
        description="Changes show up for customers right away. Switch a dish off when it runs out."
        actions={
          <form
            className="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (newCategory.trim()) addCategory.mutate(newCategory.trim());
            }}
          >
            <label htmlFor="new-category" className="sr-only">
              New category name
            </label>
            <Input
              id="new-category"
              value={newCategory}
              maxLength={60}
              onChange={(event) => setNewCategory(event.target.value)}
              placeholder="New category, e.g. Desserts"
              className="w-56"
            />
            <Button
              type="submit"
              variant="secondary"
              loading={addCategory.isPending}
              disabled={!newCategory.trim()}
            >
              <Plus /> Add category
            </Button>
          </form>
        }
      />

      <div className="mt-8 space-y-8">
        {restaurant.menu.length === 0 ? (
          <EmptyState
            title="Start with a category"
            description="Group dishes the way your paper menu does: grill, salads, drinks. Then add dishes to each."
          />
        ) : (
          restaurant.menu.map((category) => (
            <CategoryBlock
              key={category.id}
              category={category}
              currency={restaurant.currency}
              onAddItem={() => setItemTarget({ categoryId: category.id, item: null })}
              onEditItem={(item) => setItemTarget({ categoryId: category.id, item })}
              onDeleteItem={(item) => setDeleting({ kind: 'item', item })}
              onDelete={() => setDeleting({ kind: 'category', category })}
              onToggle={(item, available) => toggleAvailable.mutate({ item, available })}
              onRenamed={refresh}
            />
          ))
        )}
      </div>

      <ItemDialog
        target={itemTarget}
        categories={restaurant.menu}
        currency={restaurant.currency}
        onClose={() => setItemTarget(null)}
        onSaved={() => {
          setItemTarget(null);
          void refresh();
        }}
        onPhotoChanged={() => void refresh()}
      />

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => (open ? undefined : setDeleting(null))}
        title={
          deleting?.kind === 'category'
            ? `Delete “${deleting.category.name}”?`
            : `Delete “${deleting?.item.name}”?`
        }
        description={
          deleting?.kind === 'category'
            ? `This also removes its ${deleting.category.items.length} dishes. Orders already placed are not affected.`
            : 'Customers will no longer see it. Orders already placed are not affected.'
        }
        confirmLabel="Delete"
        destructive
        loading={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting)}
      />
    </Page>
  );
}

function CategoryBlock({
  category,
  currency,
  onAddItem,
  onEditItem,
  onDeleteItem,
  onDelete,
  onToggle,
  onRenamed,
}: {
  category: MenuCategory;
  currency: string;
  onAddItem: () => void;
  onEditItem: (item: MenuItem) => void;
  onDeleteItem: (item: MenuItem) => void;
  onDelete: () => void;
  onToggle: (item: MenuItem, available: boolean) => void;
  onRenamed: () => void;
}) {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(category.name);
  const rename = useMutation({
    mutationFn: () => partnerApi.updateCategory(category.id, { name: name.trim() }),
    onSuccess: () => {
      setRenaming(false);
      onRenamed();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  return (
    <section
      aria-label={category.name}
      className="overflow-hidden rounded-card border border-hairline bg-surface"
    >
      <header className="flex flex-wrap items-center gap-3 border-b border-hairline px-4 py-3">
        {renaming ? (
          <form
            className="flex flex-1 gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (name.trim()) rename.mutate();
            }}
          >
            <label htmlFor={`rename-${category.id}`} className="sr-only">
              Category name
            </label>
            <Input
              id={`rename-${category.id}`}
              value={name}
              autoFocus
              maxLength={60}
              onChange={(event) => setName(event.target.value)}
              size="sm"
              className="max-w-xs"
            />
            <Button type="submit" size="sm" loading={rename.isPending}>
              Save
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setRenaming(false)}>
              Cancel
            </Button>
          </form>
        ) : (
          <>
            <h2 className="text-lg font-bold">{category.name}</h2>
            <span className="text-sm font-semibold text-ink-faint tabular-nums">
              {category.items.length}
            </span>
            <div className="ml-auto flex items-center gap-1">
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={`Rename ${category.name}`}
                onClick={() => setRenaming(true)}
              >
                <Pencil />
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={`Delete ${category.name}`}
                onClick={onDelete}
              >
                <Trash2 />
              </Button>
              <Button size="sm" variant="secondary" onClick={onAddItem}>
                <Plus /> Dish
              </Button>
            </div>
          </>
        )}
      </header>
      {category.items.length === 0 ? (
        <p className="px-4 py-6 text-center text-sm text-ink-muted">No dishes yet.</p>
      ) : (
        <ul className="divide-y divide-hairline">
          {category.items.map((item) => (
            <li key={item.id} className="flex items-center gap-4 px-4 py-3">
              <span className="relative grid size-12 shrink-0 place-items-center overflow-hidden rounded-thumb bg-sunken">
                {item.imageUrl ? (
                  <Image
                    src={item.imageUrl}
                    alt=""
                    fill
                    unoptimized={!isLocalImage(item.imageUrl)}
                    sizes="48px"
                    className="object-cover"
                  />
                ) : (
                  <ImageIcon className="size-4 stroke-[1.5] text-ink-faint" aria-hidden="true" />
                )}
              </span>
              <div className={cn('min-w-0 flex-1', !item.available && 'opacity-55')}>
                <div className="flex items-baseline gap-3">
                  <p className="truncate text-sm font-semibold">{item.name}</p>
                  <p className="shrink-0 text-sm tabular-nums">
                    {formatMoney(item.price, currency)}
                  </p>
                </div>
                <MenuTags tags={item.tags} className="mt-1" />
              </div>
              <label className="flex items-center gap-2 text-caption text-ink-muted">
                <Switch
                  checked={item.available}
                  onCheckedChange={(checked) => onToggle(item, checked)}
                  aria-label={`${item.name} available`}
                />
                <span className="hidden w-16 sm:inline">
                  {item.available ? 'Available' : 'Sold out'}
                </span>
              </label>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={`Edit ${item.name}`}
                onClick={() => onEditItem(item)}
              >
                <Pencil />
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={`Delete ${item.name}`}
                onClick={() => onDeleteItem(item)}
              >
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const itemSchema = z.object({
  categoryId: z.string().min(1, 'Pick a category.'),
  name: z.string().trim().min(2, 'Give the dish a name.').max(100),
  description: z.string().trim().max(300, 'Keep it under 300 characters.'),
  price: z
    .number({ error: 'Enter a price, like 4.50.' })
    .min(0.1, 'Price must be at least 0.10.')
    .max(1000, 'Keep the price under 1,000.')
    .refine(hasCents, 'Use at most two decimals.'),
  tags: z.array(z.string()),
  available: z.boolean(),
});

type ItemValues = z.infer<typeof itemSchema>;

function ItemDialog({
  target,
  categories,
  currency,
  onClose,
  onSaved,
  onPhotoChanged,
}: {
  target: ItemTarget | null;
  categories: MenuCategory[];
  currency: string;
  onClose: () => void;
  onSaved: () => void;
  onPhotoChanged: () => void;
}) {
  return (
    <Dialog open={target !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      {target ? (
        <ItemForm
          key={target.item?.id ?? `new-${target.categoryId}`}
          target={target}
          categories={categories}
          currency={currency}
          onSaved={onSaved}
          onCancel={onClose}
          onPhotoChanged={onPhotoChanged}
        />
      ) : null}
    </Dialog>
  );
}

function ItemForm({
  target,
  categories,
  currency,
  onSaved,
  onCancel,
  onPhotoChanged,
}: {
  target: ItemTarget;
  categories: MenuCategory[];
  currency: string;
  onSaved: () => void;
  onCancel: () => void;
  onPhotoChanged: () => void;
}) {
  const editing = target.item;
  // The photo saves on its own as soon as it is picked, so it is kept apart from the form.
  const [photoUrl, setPhotoUrl] = useState(editing?.imageUrl ?? null);
  const { register, control, handleSubmit, setError, formState } = useForm<ItemValues>({
    resolver: zodResolver(itemSchema),
    defaultValues: {
      categoryId: target.categoryId,
      name: editing?.name ?? '',
      description: editing?.description ?? '',
      price: editing ? toMajor(editing.price) : (undefined as unknown as number),
      tags: editing?.tags ?? [],
      available: editing?.available ?? true,
    },
  });
  const errors = formState.errors;

  const save = async (values: ItemValues) => {
    const input = { ...values, price: toMinor(values.price) };
    try {
      if (editing) await partnerApi.updateItem(editing.id, input);
      else await partnerApi.createItem(input);
      toast.success(editing ? 'Dish updated' : `${values.name} added`);
      onSaved();
    } catch (error) {
      if (
        !applyFieldErrors(error, setError, {}, [
          'categoryId',
          'name',
          'description',
          'price',
          'tags',
        ])
      ) {
        toast.error(errorMessage(error));
      }
    }
  };

  return (
    <DialogContent title={editing ? `Edit ${editing.name}` : 'New dish'}>
      <form
        onSubmit={(event) => void handleSubmit(save)(event)}
        noValidate
        className="flex min-h-0 flex-1 flex-col"
      >
        <DialogBody className="space-y-4">
          {editing ? (
            <div className="grid gap-2 sm:grid-cols-[160px_1fr] sm:items-start sm:gap-4">
              <PhotoUpload
                kind="dish"
                imageUrl={photoUrl}
                label={editing.name}
                onUpload={async (photo) => {
                  setPhotoUrl((await partnerApi.uploadItemPhoto(editing.id, photo)).imageUrl);
                  onPhotoChanged();
                }}
                onRemove={async () => {
                  setPhotoUrl((await partnerApi.removeItemPhoto(editing.id)).imageUrl);
                  onPhotoChanged();
                }}
              />
              <p className="text-caption text-ink-muted sm:pt-2">
                A square photo of the dish itself works best. Photos save as soon as you pick them.
              </p>
            </div>
          ) : (
            <p className="rounded-input bg-sunken px-3 py-2.5 text-caption text-ink-muted">
              You can add a photo once the dish is saved.
            </p>
          )}
          <Field label="Name" htmlFor="item-name" error={errors.name?.message}>
            <Input
              id="item-name"
              {...register('name')}
              {...describedBy('item-name', errors.name?.message)}
            />
          </Field>
          <Field
            label="Description"
            htmlFor="item-description"
            optional
            error={errors.description?.message}
          >
            <Textarea
              id="item-description"
              rows={2}
              {...register('description')}
              {...describedBy('item-description', errors.description?.message)}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={`Price (${currency})`} htmlFor="item-price" error={errors.price?.message}>
              <Input
                id="item-price"
                type="number"
                inputMode="decimal"
                step={0.01}
                min={0.1}
                {...register('price', { valueAsNumber: true })}
                {...describedBy('item-price', errors.price?.message)}
              />
            </Field>
            <Field label="Category" htmlFor="item-category" error={errors.categoryId?.message}>
              <Controller
                control={control}
                name="categoryId"
                render={({ field }) => (
                  <Select
                    id="item-category"
                    options={categories.map((category) => ({
                      value: category.id,
                      label: category.name,
                    }))}
                    value={field.value}
                    onValueChange={field.onChange}
                    onBlur={field.onBlur}
                    ref={field.ref}
                    placeholder="Pick a category"
                    {...describedBy('item-category', errors.categoryId?.message)}
                  />
                )}
              />
            </Field>
          </div>
          <Controller
            control={control}
            name="tags"
            render={({ field }) => (
              <fieldset>
                <legend className="mb-2 text-sm font-semibold">Tags</legend>
                <div className="flex flex-wrap gap-2">
                  {(Object.keys(MENU_TAGS) as KnownMenuTag[]).map((tag) => {
                    const on = field.value.includes(tag);
                    return (
                      <FilterChip
                        key={tag}
                        pressed={on}
                        onClick={() =>
                          field.onChange(
                            on
                              ? field.value.filter((value) => value !== tag)
                              : [...field.value, tag],
                          )
                        }
                      >
                        {MENU_TAGS[tag].label}
                      </FilterChip>
                    );
                  })}
                </div>
              </fieldset>
            )}
          />
          <Controller
            control={control}
            name="available"
            render={({ field }) => (
              <label className="flex items-center gap-3 text-sm">
                <Switch checked={field.value} onCheckedChange={field.onChange} />
                Available to order
              </label>
            )}
          />
        </DialogBody>
        <DialogFooter>
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" loading={formState.isSubmitting}>
            {editing ? 'Save dish' : 'Add dish'}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
