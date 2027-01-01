import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Button } from '@/components/ui/button';

describe('Button', () => {
  it('is as tall as a field by default, so it lines up next to inputs', () => {
    render(<Button>Save</Button>);
    expect(screen.getByRole('button', { name: 'Save' })).toHaveClass('h-control');
  });

  it('keeps link buttons flat instead of giving them button height and padding', () => {
    render(<Button variant="link">Opening hours</Button>);
    const link = screen.getByRole('button', { name: 'Opening hours' });
    expect(link).toHaveClass('h-auto', 'px-0');
    expect(link).not.toHaveClass('h-control');
  });

  it('marks itself busy while loading', () => {
    render(<Button loading>Pay</Button>);
    expect(screen.getByRole('button', { name: /Pay/ })).toHaveAttribute('aria-busy', 'true');
  });
});
