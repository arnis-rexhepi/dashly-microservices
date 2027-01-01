import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

/**
 * tailwind-merge only knows Tailwind's default theme. Without this list it reads
 * our own sizes such as `text-caption` as text colours and drops them when a
 * colour class follows. Keep it in step with the tokens in globals.css.
 */
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: ['caption', 'md'],
      spacing: ['control-sm', 'control', 'control-lg'],
      radius: ['input', 'thumb', 'card', 'sheet', 'hero'],
      shadow: ['card', 'float'],
      container: ['app'],
    },
  },
});

/** Joins class names and lets later Tailwind classes override earlier ones. */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

/**
 * Shortens a UUID to the six characters staff read aloud. Ids are UUIDv7, whose
 * first characters encode the creation time, so orders placed together would
 * share a prefix; the last characters are random.
 */
export function shortId(id: string): string {
  return id.replaceAll('-', '').slice(-6).toUpperCase();
}

/** Up to two capital letters from a name, for avatars and photo placeholders. */
export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');
}
