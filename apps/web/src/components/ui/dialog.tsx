'use client';

import { X } from 'lucide-react';
import { AlertDialog as AlertPrimitive, Dialog as DialogPrimitive } from 'radix-ui';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Button } from './button';

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;

const overlayClass = 'fixed inset-0 z-50 bg-ink/40 data-[state=open]:animate-fade-in';

/**
 * A centred dialog on larger screens that becomes a bottom sheet on phones,
 * where it is easier to reach with a thumb.
 */
export function DialogContent({
  className,
  children,
  title,
  description,
  ...props
}: ComponentProps<typeof DialogPrimitive.Content> & {
  title: ReactNode;
  description?: ReactNode;
}) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className={overlayClass} />
      <DialogPrimitive.Content
        className={cn(
          'fixed z-50 flex max-h-[92dvh] w-full flex-col overflow-hidden bg-surface outline-none data-[state=open]:animate-rise-in',
          'inset-x-0 bottom-0 rounded-t-sheet',
          'sm:inset-auto sm:top-1/2 sm:left-1/2 sm:max-w-lg sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-sheet sm:shadow-float',
          className,
        )}
        {...props}
      >
        <DialogHeader title={title} description={description} className="px-5 pt-5" />
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

/** Title, optional description and close button, shared by dialogs and side sheets. */
function DialogHeader({
  title,
  description,
  closeLabel = 'Close',
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  closeLabel?: string;
  className?: string;
}) {
  return (
    <div className={cn('flex items-start justify-between gap-4', className)}>
      <div className="space-y-1">
        <DialogPrimitive.Title className="text-xl font-bold">{title}</DialogPrimitive.Title>
        {/* Screen readers announce a dialog's description, so fall back to the title. */}
        <DialogPrimitive.Description className={description ? 'text-sm text-ink-muted' : 'sr-only'}>
          {description ?? title}
        </DialogPrimitive.Description>
      </div>
      <DialogPrimitive.Close asChild>
        <Button variant="ghost" size="icon-sm" aria-label={closeLabel} className="-mt-1 -mr-2">
          <X />
        </Button>
      </DialogPrimitive.Close>
    </div>
  );
}

/** A panel that slides in from the right, such as the bag. */
export function SheetContent({
  title,
  description,
  closeLabel,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  closeLabel?: string;
  children: ReactNode;
}) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className={overlayClass} />
      <DialogPrimitive.Content className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col bg-surface shadow-float outline-none data-[state=open]:animate-fade-in sm:inset-y-3 sm:right-3 sm:rounded-sheet">
        <DialogHeader
          title={title}
          description={description}
          closeLabel={closeLabel}
          className="border-b border-hairline px-5 py-4"
        />
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

/** Scrollable middle part of a dialog. */
export function DialogBody({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('flex-1 overflow-y-auto px-5 py-4', className)} {...props} />;
}

/** Bottom action row of a dialog. */
export function DialogFooter({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      className={cn(
        'flex flex-col-reverse gap-2 border-t border-hairline bg-surface px-5 py-3 sm:flex-row sm:justify-end',
        className,
      )}
      {...props}
    />
  );
}

/**
 * Asks "are you sure?" before something that cannot be undone. The confirm
 * button shows a spinner while `onConfirm` runs and the dialog closes after.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Keep it',
  destructive = false,
  loading = false,
  onConfirm,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  children?: ReactNode;
}) {
  return (
    <AlertPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <AlertPrimitive.Portal>
        <AlertPrimitive.Overlay className={overlayClass} />
        <AlertPrimitive.Content
          className={cn(
            'fixed z-50 w-[calc(100%-2rem)] max-w-md rounded-sheet bg-surface p-6 shadow-float outline-none data-[state=open]:animate-fade-in',
            'top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2',
          )}
        >
          <AlertPrimitive.Title className="text-lg font-bold">{title}</AlertPrimitive.Title>
          <AlertPrimitive.Description className="mt-1.5 text-sm text-ink-muted">
            {description}
          </AlertPrimitive.Description>
          {children}
          <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <AlertPrimitive.Cancel asChild>
              <Button variant="secondary">{cancelLabel}</Button>
            </AlertPrimitive.Cancel>
            <Button
              variant={destructive ? 'danger' : 'primary'}
              loading={loading}
              onClick={(event) => {
                event.preventDefault();
                onConfirm();
              }}
            >
              {confirmLabel}
            </Button>
          </div>
        </AlertPrimitive.Content>
      </AlertPrimitive.Portal>
    </AlertPrimitive.Root>
  );
}
