import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { RestaurantCard } from '@/components/restaurant/restaurant-card';
import type { RestaurantSummary } from '@/lib/api/types';

const base: RestaurantSummary = {
  id: 'r1',
  slug: 'qebaptore-te-sheshi',
  name: 'Qebaptore te Sheshi',
  description: 'Grill classics',
  cuisines: ['albanian', 'grill'],
  address: { line: 'Rr. Garibaldi 8, Prishtinë', location: { lat: 42.6608, lng: 21.1641 } },
  priceLevel: 2,
  rating: 4.7,
  ratingCount: 1842,
  deliveryFee: 150,
  minOrder: 500,
  currency: 'EUR',
  prepTimeMinutes: 25,
  coverColor: '#7A2E1E',
  imageUrl: null,
  isOpen: true,
  nextOpensAt: null,
};

describe('RestaurantCard', () => {
  it('shows the name, cuisines, rating and delivery fee of an open restaurant', () => {
    render(<RestaurantCard restaurant={base} />);
    expect(screen.getByRole('heading', { name: 'Qebaptore te Sheshi' })).toBeInTheDocument();
    expect(screen.getByText('Albanian, Grill')).toBeInTheDocument();
    expect(screen.getByText('4.7')).toBeInTheDocument();
    expect(screen.getByText('(1,842)')).toBeInTheDocument();
    expect(screen.getByText('€1.50 delivery')).toBeInTheDocument();
    expect(screen.getByRole('link')).toHaveAttribute('href', '/r/qebaptore-te-sheshi');
    expect(screen.queryByText(/Closed/)).not.toBeInTheDocument();
  });

  it('says when a closed restaurant opens again', () => {
    render(
      <RestaurantCard
        restaurant={{ ...base, isOpen: false, nextOpensAt: '2026-12-21T09:00:00.000Z' }}
        now={new Date('2026-12-21T06:00:00.000Z')}
      />,
    );
    expect(screen.getByText('Closed · opens 10:00')).toBeInTheDocument();
  });

  it('highlights free delivery and labels new restaurants without ratings', () => {
    render(<RestaurantCard restaurant={{ ...base, deliveryFee: 0, ratingCount: 0 }} />);
    expect(screen.getByText('Free delivery')).toBeInTheDocument();
    expect(screen.getByText('New')).toBeInTheDocument();
  });
});
