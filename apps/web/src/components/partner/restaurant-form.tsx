'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useCallback } from 'react';
import { Controller, useForm, useWatch, type UseFormSetError } from 'react-hook-form';
import { z } from 'zod';
import { PickLocationMap } from '@/components/map';
import { RestaurantCover } from '@/components/restaurant/cover';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Field, describedBy } from '@/components/ui/field';
import { Input, Textarea } from '@/components/ui/input';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { Select } from '@/components/ui/select';
import type { GeoPoint, OpeningHours, RestaurantInput } from '@/lib/api/types';
import { hasCents, toMajor, toMinor } from '@/lib/format/money';
import { WEEK_ORDER, WEEKDAY_NAMES, halfHourTimes } from '@/lib/format/time';
import { PRICE_LEVELS, type PriceLevel } from '@/lib/restaurants';
import { cn } from '@/lib/utils';

// Same rule as the API: 00:00 to 23:59, or 24:00 as a closing time for kitchens open all day.
const TIME = /^(([01]\d|2[0-3]):[0-5]\d|24:00)$/;

const PRICE_LEVEL_OPTIONS = (['1', '2', '3'] as const).map((value) => ({
  value,
  label: PRICE_LEVELS[Number(value) as PriceLevel].symbol,
}));

/** Dropdown choices for an opening or closing time, keeping the saved one. */
function timeOptions(current: string, endOfDay = false) {
  return halfHourTimes({ endOfDay, keep: current }).map((time) => ({ value: time, label: time }));
}

const daySchema = z.object({
  day: z.number().int().min(0).max(6),
  closed: z.boolean(),
  open: z.string(),
  close: z.string(),
});

const schema = z
  .object({
    name: z.string().trim().min(2, 'Give the restaurant a name.').max(80),
    description: z.string().trim().min(10, 'Two short sentences are enough.').max(400),
    cuisines: z
      .string()
      .trim()
      .min(2, 'Add at least one cuisine, like “albanian, grill”.')
      .max(120),
    line: z.string().trim().min(3, 'Enter the street and number.').max(200),
    location: z
      .object({ lat: z.number(), lng: z.number() }, { error: 'Drop a pin on the map.' })
      .nullable(),
    priceLevel: z.enum(['1', '2', '3']),
    deliveryFee: z
      .number({ error: 'Enter an amount, like 1.50.' })
      .min(0)
      .max(20, 'Keep the delivery fee under 20.')
      .refine(hasCents, 'Use at most two decimals.'),
    minOrder: z
      .number({ error: 'Enter an amount, like 8.' })
      .min(0)
      .max(200, 'Keep the minimum order under 200.')
      .refine(hasCents, 'Use at most two decimals.'),
    prepTimeMinutes: z.number({ error: 'Enter minutes.' }).int().min(5).max(120),
    hours: z.array(daySchema).length(7),
  })
  .superRefine((values, ctx) => {
    if (!values.location) {
      ctx.addIssue({
        code: 'custom',
        path: ['location'],
        message: 'Drop a pin on the map so couriers can find you.',
      });
    }
    values.hours.forEach((day, index) => {
      if (day.closed) return;
      for (const field of ['open', 'close'] as const) {
        if (!TIME.test(day[field])) {
          ctx.addIssue({
            code: 'custom',
            path: ['hours', index, field],
            message: 'Use times like 10:00.',
          });
        }
      }
    });
  });

type FormValues = z.infer<typeof schema>;

/** The values the form starts with, from an existing restaurant or sensible defaults. */
export interface RestaurantFormInitial {
  name: string;
  description: string;
  cuisines: string[];
  address: { line: string; location: GeoPoint | null };
  priceLevel: PriceLevel;
  deliveryFee: number;
  minOrder: number;
  prepTimeMinutes: number;
  /** Kept as it is: the API still stores a cover colour, which the form does not edit. */
  coverColor: string;
  openingHours: OpeningHours[];
}

export const EMPTY_RESTAURANT: RestaurantFormInitial = {
  name: '',
  description: '',
  cuisines: [],
  address: { line: '', location: null },
  priceLevel: 2,
  deliveryFee: 150,
  minOrder: 800,
  prepTimeMinutes: 20,
  coverColor: '#141414',
  openingHours: WEEK_ORDER.map((day) => ({ day, open: '10:00', close: '23:00' })),
};

function toFormValues(initial: RestaurantFormInitial): FormValues {
  return {
    name: initial.name,
    description: initial.description,
    cuisines: initial.cuisines.join(', '),
    line: initial.address.line,
    location: initial.address.location,
    priceLevel: String(initial.priceLevel) as FormValues['priceLevel'],
    deliveryFee: toMajor(initial.deliveryFee),
    minOrder: toMajor(initial.minOrder),
    prepTimeMinutes: initial.prepTimeMinutes,
    hours: WEEK_ORDER.map((day) => {
      const slot = initial.openingHours.find((entry) => entry.day === day);
      return { day, closed: !slot, open: slot?.open ?? '10:00', close: slot?.close ?? '23:00' };
    }),
  };
}

function toInput(values: FormValues, coverColor: string): RestaurantInput {
  return {
    name: values.name,
    description: values.description,
    cuisines: values.cuisines
      .split(',')
      .map((cuisine) => cuisine.trim().toLowerCase().replace(/\s+/g, '_'))
      .filter(Boolean),
    address: { line: values.line, location: values.location! },
    priceLevel: Number(values.priceLevel) as PriceLevel,
    deliveryFee: toMinor(values.deliveryFee),
    minOrder: toMinor(values.minOrder),
    prepTimeMinutes: values.prepTimeMinutes,
    coverColor,
    openingHours: values.hours
      .filter((day) => !day.closed)
      .map(({ day, open, close }) => ({ day, open, close })),
  };
}

/** API field names that differ from the form's own names. */
export const RESTAURANT_FIELD_ALIASES = {
  'address.line': 'line',
  'address.location': 'location',
  openingHours: 'hours',
} as const;

/**
 * Profile, address, fees and opening hours of a restaurant. Used for the first
 * setup and for later changes in Settings.
 */
export function RestaurantForm({
  initial,
  submitLabel,
  onSubmit,
  coverPhoto,
}: {
  initial: RestaurantFormInitial;
  submitLabel: string;
  /** Saves the values and resolves true when they were stored, so the form can mark itself clean. */
  onSubmit: (input: RestaurantInput, setError: UseFormSetError<FormValues>) => Promise<boolean>;
  /** The cover photo uploader. Left out during first setup, before the restaurant exists. */
  coverPhoto?: React.ReactNode;
}) {
  const {
    register,
    control,
    handleSubmit,
    setValue,
    setError,
    reset,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: toFormValues(initial) });

  const [name, hours] = useWatch({ control, name: ['name', 'hours'] });
  const pickLocation = useCallback(
    (point: GeoPoint) => setValue('location', point, { shouldDirty: true, shouldValidate: true }),
    [setValue],
  );

  const submit = async (values: FormValues) => {
    if (await onSubmit(toInput(values, initial.coverColor), setError)) reset(values);
  };

  return (
    <form onSubmit={(event) => void handleSubmit(submit)(event)} noValidate className="space-y-10">
      <FormSection
        title="Profile"
        description="What customers see on the browse page and your menu."
      >
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
          <div className="space-y-5">
            <Field label="Restaurant name" htmlFor="name" error={errors.name?.message}>
              <Input
                id="name"
                {...register('name')}
                {...describedBy('name', errors.name?.message)}
              />
            </Field>
            <Field
              label="Short description"
              htmlFor="description"
              error={errors.description?.message}
              hint="One or two sentences about the food and the place."
            >
              <Textarea
                id="description"
                rows={3}
                {...register('description')}
                {...describedBy('description', errors.description?.message, true)}
              />
            </Field>
            <Field
              label="Cuisines"
              htmlFor="cuisines"
              error={errors.cuisines?.message}
              hint="Separate with commas: albanian, grill"
            >
              <Input
                id="cuisines"
                {...register('cuisines')}
                {...describedBy('cuisines', errors.cuisines?.message, true)}
              />
            </Field>
          </div>
          <div className="space-y-3">
            <p className="text-sm font-semibold">Cover photo</p>
            {coverPhoto ?? (
              <>
                <RestaurantCover name={name || 'Your restaurant'} imageUrl={null} />
                <p className="text-caption text-ink-muted">
                  You can upload a cover photo as soon as the restaurant is created.
                </p>
              </>
            )}
          </div>
        </div>
      </FormSection>

      <FormSection
        title="Address"
        description="Where couriers pick up. Drag the pin onto your door."
      >
        <Field label="Street and number" htmlFor="line" error={errors.line?.message}>
          <Input
            id="line"
            placeholder="Rr. Garibaldi 8, Prishtinë"
            {...register('line')}
            {...describedBy('line', errors.line?.message)}
          />
        </Field>
        <Controller
          control={control}
          name="location"
          render={({ field }) => (
            <div className="mt-4">
              <div
                className={cn(
                  'h-64 overflow-hidden rounded-card border',
                  errors.location ? 'border-danger' : 'border-hairline',
                )}
              >
                <PickLocationMap value={field.value} onChange={pickLocation} icon="restaurant" />
              </div>
              <p
                className={cn(
                  'mt-2 text-caption',
                  errors.location ? 'text-danger' : 'text-ink-muted',
                )}
              >
                {errors.location?.message ?? 'Tap the map to place the pin.'}
              </p>
            </div>
          )}
        />
      </FormSection>

      <FormSection
        title="Delivery"
        description="Prices are in euros. Customers see these before they order."
      >
        <div className="grid gap-5 sm:grid-cols-3">
          <Field label="Delivery fee (€)" htmlFor="deliveryFee" error={errors.deliveryFee?.message}>
            <Input
              id="deliveryFee"
              type="number"
              inputMode="decimal"
              step={0.01}
              min={0}
              {...register('deliveryFee', { valueAsNumber: true })}
              {...describedBy('deliveryFee', errors.deliveryFee?.message)}
            />
          </Field>
          <Field label="Minimum order (€)" htmlFor="minOrder" error={errors.minOrder?.message}>
            <Input
              id="minOrder"
              type="number"
              inputMode="decimal"
              step={0.01}
              min={0}
              {...register('minOrder', { valueAsNumber: true })}
              {...describedBy('minOrder', errors.minOrder?.message)}
            />
          </Field>
          <Field
            label="Usual prep time (min)"
            htmlFor="prepTimeMinutes"
            error={errors.prepTimeMinutes?.message}
          >
            <Input
              id="prepTimeMinutes"
              type="number"
              inputMode="numeric"
              min={5}
              {...register('prepTimeMinutes', { valueAsNumber: true })}
              {...describedBy('prepTimeMinutes', errors.prepTimeMinutes?.message)}
            />
          </Field>
        </div>
        <Controller
          control={control}
          name="priceLevel"
          render={({ field }) => (
            <div className="mt-5 flex flex-col gap-1.5">
              <p className="text-sm font-semibold" aria-hidden="true">
                Price level
              </p>
              <SegmentedControl
                label="Price level"
                value={field.value}
                onValueChange={field.onChange}
                className="self-start"
                options={PRICE_LEVEL_OPTIONS}
                aria-describedby="price-level-hint"
              />
              <p id="price-level-hint" className="text-caption text-ink-muted">
                {PRICE_LEVELS[Number(field.value) as PriceLevel].hint}
              </p>
            </div>
          )}
        />
      </FormSection>

      <FormSection
        title="Opening hours"
        description="Prishtina time. A closing time earlier than opening means after midnight."
      >
        <div className="divide-y divide-hairline overflow-hidden rounded-card border border-hairline bg-surface">
          {hours.map((day, index) => (
            <div key={day.day} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
              <span className="w-28 text-sm font-semibold">{WEEKDAY_NAMES[day.day]}</span>
              <label className="inline-flex items-center gap-2 text-sm text-ink-muted">
                <Checkbox
                  checked={!day.closed}
                  onCheckedChange={(checked) =>
                    setValue(`hours.${index}.closed`, checked !== true, { shouldDirty: true })
                  }
                />
                Open
              </label>
              {day.closed ? (
                <span className="text-sm text-ink-muted">Closed all day</span>
              ) : (
                <span className="flex items-center gap-2">
                  <label className="sr-only" htmlFor={`open-${day.day}`}>
                    {WEEKDAY_NAMES[day.day]} opens at
                  </label>
                  <Controller
                    control={control}
                    name={`hours.${index}.open`}
                    render={({ field }) => (
                      <Select
                        id={`open-${day.day}`}
                        options={timeOptions(field.value)}
                        value={field.value}
                        onValueChange={field.onChange}
                        onBlur={field.onBlur}
                        ref={field.ref}
                        className="w-28 tabular-nums"
                        {...describedBy(`hours-${day.day}`, errors.hours?.[index]?.open?.message)}
                      />
                    )}
                  />
                  <span aria-hidden="true" className="text-ink-muted">
                    –
                  </span>
                  <label className="sr-only" htmlFor={`close-${day.day}`}>
                    {WEEKDAY_NAMES[day.day]} closes at
                  </label>
                  <Controller
                    control={control}
                    name={`hours.${index}.close`}
                    render={({ field }) => (
                      <Select
                        id={`close-${day.day}`}
                        options={timeOptions(field.value, true)}
                        value={field.value}
                        onValueChange={field.onChange}
                        onBlur={field.onBlur}
                        ref={field.ref}
                        className="w-28 tabular-nums"
                        {...describedBy(`hours-${day.day}`, errors.hours?.[index]?.close?.message)}
                      />
                    )}
                  />
                </span>
              )}
              {errors.hours?.[index]?.open || errors.hours?.[index]?.close ? (
                <span
                  id={`hours-${day.day}-error`}
                  role="alert"
                  className="text-caption text-danger"
                >
                  {(errors.hours[index]?.open ?? errors.hours[index]?.close)?.message}
                </span>
              ) : null}
            </div>
          ))}
        </div>
        {errors.hours?.message ? (
          <p className="mt-2 text-caption text-danger">{errors.hours.message}</p>
        ) : null}
      </FormSection>

      <div className="sticky bottom-0 -mx-4 flex items-center justify-end gap-3 border-t border-hairline bg-surface/95 px-4 py-3 backdrop-blur-xs sm:mx-0 sm:px-0">
        {isDirty ? (
          <span className="mr-auto text-caption text-ink-muted">You have unsaved changes</span>
        ) : null}
        <Button type="submit" loading={isSubmitting}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

function FormSection({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <section className="grid gap-4 border-t border-hairline pt-6 md:grid-cols-[220px_minmax(0,1fr)] md:gap-10">
      <div>
        <h2 className="text-lg font-bold">{title}</h2>
        <p className="mt-1 text-caption text-ink-muted">{description}</p>
      </div>
      <div>{children}</div>
    </section>
  );
}
