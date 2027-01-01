import { describe, expect, it } from 'vitest';
import { COURIER_VISIBLE_STATUSES, VEHICLE_OPTIONS, deliveryStatusLabel } from './status';

describe('deliveryStatusLabel', () => {
  it('turns known statuses into words', () => {
    expect(deliveryStatusLabel('picked_up')).toBe('Picked up');
    expect(deliveryStatusLabel('assigned')).toBe('On the way to the restaurant');
  });

  it('keeps an unknown status readable instead of showing underscores', () => {
    expect(deliveryStatusLabel('waiting_at_door')).toBe('waiting at door');
  });
});

describe('VEHICLE_OPTIONS', () => {
  it('lists every vehicle with its label, in a stable order', () => {
    expect(VEHICLE_OPTIONS).toEqual([
      { value: 'bicycle', label: 'Bicycle' },
      { value: 'scooter', label: 'Scooter' },
      { value: 'car', label: 'Car' },
    ]);
  });
});

describe('COURIER_VISIBLE_STATUSES', () => {
  it('shows the courier only while the food is on its way', () => {
    expect(COURIER_VISIBLE_STATUSES).toContain('picked_up');
    expect(COURIER_VISIBLE_STATUSES).not.toContain('pending_payment');
    expect(COURIER_VISIBLE_STATUSES).not.toContain('delivered');
  });
});
