import Image from 'next/image';
import { cn, initials } from '@/lib/utils';

/**
 * Demo photos in the web app's own public folder go through the Next.js image
 * optimizer, which serves a right-sized WebP. Partner uploads are already resized
 * to WebP by the restaurant service, and links to other sites are shown as they are.
 */
export function isLocalImage(src: string): boolean {
  return src.startsWith('/images/');
}

/**
 * A restaurant's photo. Without one it shows the restaurant's initials on a soft
 * brand tint, so a new restaurant still looks finished.
 */
export function RestaurantCover({
  name,
  imageUrl,
  variant = 'card',
  closed = false,
  priority = false,
  className,
  children,
}: {
  name: string;
  imageUrl: string | null;
  variant?: 'card' | 'hero';
  closed?: boolean;
  /** Load straight away instead of lazily; for photos visible without scrolling. */
  priority?: boolean;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        'relative isolate overflow-hidden bg-sunken',
        variant === 'card' ? 'aspect-[4/3] rounded-card' : 'h-full w-full',
        className,
      )}
    >
      {imageUrl ? (
        <Image
          src={imageUrl}
          alt=""
          fill
          priority={priority}
          unoptimized={!isLocalImage(imageUrl)}
          sizes={
            variant === 'card'
              ? '(min-width: 1024px) 400px, (min-width: 640px) 50vw, 100vw'
              : '100vw'
          }
          className={cn(
            '-z-10 object-cover transition-[filter,transform] duration-300 ease-[var(--ease-snappy)]',
            closed && 'grayscale-30',
          )}
        />
      ) : (
        <div
          aria-hidden="true"
          className="absolute inset-0 -z-10 grid place-items-center bg-brand-soft"
        >
          <span className="text-5xl font-bold text-brand/35">{initials(name)}</span>
        </div>
      )}
      {children}
    </div>
  );
}
