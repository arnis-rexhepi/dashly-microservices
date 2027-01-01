import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { OrderTimeline } from '@/components/order/order-timeline';

describe('OrderTimeline', () => {
  it('lists every step and marks the one in progress', () => {
    render(
      <OrderTimeline
        order={{
          status: 'paid',
          timeline: [
            { step: 'placed', at: '2026-12-21T12:00:00.000Z' },
            { step: 'paid', at: '2026-12-21T12:01:00.000Z' },
          ],
          cancellationReason: null,
          refundStatus: 'none',
        }}
      />,
    );
    const steps = within(screen.getByRole('list', { name: 'Order progress' })).getAllByRole(
      'listitem',
    );
    expect(steps).toHaveLength(7);
    expect(steps[2]).toHaveAttribute('aria-current', 'step');
    expect(steps[2]).toHaveTextContent('Kitchen accepted');
    expect(steps[0]).toHaveTextContent('13:00');
  });

  it('explains a cancellation in plain words and shows the refund', () => {
    render(
      <OrderTimeline
        order={{
          status: 'cancelled',
          timeline: [
            { step: 'placed', at: '2026-12-21T12:00:00.000Z' },
            { step: 'paid', at: '2026-12-21T12:01:00.000Z' },
            { step: 'cancelled', at: '2026-12-21T12:04:00.000Z' },
            { step: 'refunded', at: '2026-12-21T12:05:00.000Z' },
          ],
          cancellationReason: 'no_courier_found',
          refundStatus: 'refunded',
        }}
      />,
    );
    expect(screen.getByText('No courier was free nearby to bring this order.')).toBeInTheDocument();
    expect(screen.getByText('Refunded')).toBeInTheDocument();
    expect(screen.queryByText('Delivered')).not.toBeInTheDocument();
  });
});
