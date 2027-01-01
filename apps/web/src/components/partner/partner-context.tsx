'use client';

import { createContext, useContext } from 'react';
import type { PartnerRestaurant } from '@/lib/api/types';

const PartnerContext = createContext<PartnerRestaurant | null>(null);

export const PartnerProvider = PartnerContext.Provider;

/** The signed-in partner's restaurant. Only available inside the partner area. */
export function usePartnerRestaurant(): PartnerRestaurant {
  const restaurant = useContext(PartnerContext);
  if (!restaurant) throw new Error('usePartnerRestaurant must be used inside the partner area');
  return restaurant;
}

export const PARTNER_RESTAURANT_KEY = ['partner', 'restaurant'] as const;
