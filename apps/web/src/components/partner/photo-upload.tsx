'use client';

import { ImagePlus, Trash2, Upload } from 'lucide-react';
import Image from 'next/image';
import { useId, useRef, useState } from 'react';
import { toast } from 'sonner';
import { isLocalImage } from '@/components/restaurant/cover';
import { Button } from '@/components/ui/button';
import {
  COVER_RULES,
  DISH_RULES,
  PHOTO_TYPES,
  PhotoError,
  preparePhoto,
} from '@/lib/images/prepare-photo';

import { cn } from '@/lib/utils';
import { errorMessage } from '@/lib/api/errors';

/**
 * Pick, drop, replace or remove a photo. The photo is uploaded as soon as it is
 * chosen, separately from the rest of the form, so a big upload never holds up
 * saving the other fields.
 */
export function PhotoUpload({
  kind,
  imageUrl,
  label,
  onUpload,
  onRemove,
  className,
}: {
  kind: 'cover' | 'dish';
  imageUrl: string | null;
  /** What the photo is of, for screen readers, like "Zgara 27 cover". */
  label: string;
  onUpload: (photo: Blob) => Promise<void>;
  onRemove: () => Promise<void>;
  className?: string;
}) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<'uploading' | 'removing' | null>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rules = kind === 'cover' ? COVER_RULES : DISH_RULES;

  const upload = async (file: File | undefined) => {
    if (!file || busy) return;
    setError(null);
    setBusy('uploading');
    try {
      await onUpload(await preparePhoto(file, rules));
      toast.success('Photo updated.');
    } catch (err) {
      setError(err instanceof PhotoError ? err.message : errorMessage(err));
    } finally {
      setBusy(null);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const remove = async () => {
    setError(null);
    setBusy('removing');
    try {
      await onRemove();
      toast.success('Photo removed.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className={cn('space-y-2.5', className)}>
      <label
        htmlFor={inputId}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          void upload(event.dataTransfer.files[0]);
        }}
        className={cn(
          'group relative block cursor-pointer overflow-hidden rounded-card bg-sunken',
          kind === 'cover' ? 'aspect-[16/10]' : 'aspect-square',
          'outline-offset-2 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand',
          dragging && 'ring-2 ring-brand',
          busy && 'cursor-wait',
        )}
      >
        {imageUrl ? (
          <>
            <Image
              src={imageUrl}
              alt={label}
              fill
              unoptimized={!isLocalImage(imageUrl)}
              sizes={kind === 'cover' ? '(min-width: 1024px) 420px, 100vw' : '200px'}
              className="object-cover"
            />
            <span className="absolute inset-0 grid place-items-center bg-ink/0 text-sm font-semibold text-white opacity-0 transition-[background-color,opacity] duration-150 group-hover:bg-ink/45 group-hover:opacity-100">
              <span className="inline-flex items-center gap-2">
                <Upload className="size-4 stroke-[2]" aria-hidden="true" />
                Replace photo
              </span>
            </span>
          </>
        ) : (
          <span
            className={cn(
              'absolute inset-0 flex flex-col items-center justify-center gap-2 border-2 border-dashed px-4 text-center transition-colors duration-150',
              'rounded-card',
              dragging
                ? 'border-brand bg-brand-soft'
                : 'border-hairline-strong group-hover:border-ink/40',
            )}
          >
            <span className="grid size-11 place-items-center rounded-full bg-surface shadow-card">
              <ImagePlus className="size-5 stroke-[1.75] text-ink" aria-hidden="true" />
            </span>
            <span className="text-sm font-semibold">
              {kind === 'cover' ? 'Add a cover photo' : 'Add a photo'}
            </span>
            <span className="text-xs text-ink-muted">
              Drop it here or click. JPG, PNG or WebP, at least {rules.minWidth}×{rules.minHeight}.
            </span>
          </span>
        )}
        {busy === 'uploading' ? (
          <span className="absolute inset-0 grid place-items-center bg-surface/70 text-sm font-semibold backdrop-blur-xs">
            Uploading…
          </span>
        ) : null}
        <input
          ref={inputRef}
          id={inputId}
          type="file"
          accept={PHOTO_TYPES.join(',')}
          className="sr-only"
          disabled={busy !== null}
          aria-label={imageUrl ? `Replace the ${label} photo` : `Upload a ${label} photo`}
          onChange={(event) => void upload(event.target.files?.[0])}
        />
      </label>

      {error ? (
        <p role="alert" className="text-caption text-danger">
          {error}
        </p>
      ) : null}

      {imageUrl ? (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={busy !== null}
            onClick={() => inputRef.current?.click()}
          >
            <Upload aria-hidden="true" />
            Replace
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            loading={busy === 'removing'}
            disabled={busy !== null}
            onClick={() => void remove()}
          >
            <Trash2 aria-hidden="true" />
            Remove
          </Button>
        </div>
      ) : null}
    </div>
  );
}
