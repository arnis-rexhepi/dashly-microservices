import { describe, expect, it } from 'vitest';
import { cn } from '@/lib/utils';

describe('cn', () => {
  it('keeps our own text sizes next to a text colour', () => {
    expect(cn('text-caption', 'text-ink')).toBe('text-caption text-ink');
    expect(cn('text-md text-ink-muted')).toBe('text-md text-ink-muted');
  });

  it('lets a later size or height replace an earlier one', () => {
    expect(cn('text-sm', 'text-caption')).toBe('text-caption');
    expect(cn('h-control', 'h-control-sm')).toBe('h-control-sm');
    expect(cn('rounded-card', 'rounded-full')).toBe('rounded-full');
  });
});
