import { describe, expect, it } from 'vitest';
import {
  accessFor,
  isCredentialRoute,
  isPhotoUpload,
  isSuspiciousPath,
  pathOf,
} from '../src/edge/access.js';

describe('accessFor', () => {
  it.each([
    ['POST', '/api/auth/register'],
    ['POST', '/api/auth/login'],
    ['POST', '/api/auth/refresh'],
    ['POST', '/api/auth/logout'],
    ['GET', '/api/restaurants'],
    ['GET', '/api/restaurants/cuisines'],
    ['HEAD', '/api/restaurants/pizza-bar'],
    ['POST', '/api/payments/webhooks/stripe'],
    ['GET', '/api/docs'],
    ['GET', '/api/docs/specs/order.json'],
    ['GET', '/api/health'],
    ['GET', '/api/media/restaurants/r-1/p-1.webp'],
    ['HEAD', '/api/media/restaurants/r-1/p-1.webp'],
  ])('%s %s is public', (method, path) => {
    expect(accessFor(method, path)).toBe('public');
  });

  it.each([
    ['GET', '/api/auth/me'],
    ['GET', '/api/auth/login'],
    ['POST', '/api/restaurants'],
    ['POST', '/api/orders'],
    ['GET', '/api/payments/webhooks/stripe'],
    ['GET', '/api/partner/restaurant'],
    ['GET', '/api/ws'],
    ['GET', '/api/unknown'],
    ['GET', '/api/restaurantsx'],
    ['POST', '/api/media/restaurants/r-1/p-1.webp'],
    ['DELETE', '/api/media/restaurants/r-1/p-1.webp'],
    ['GET', '/api/mediax'],
  ])('%s %s needs a signed-in user', (method, path) => {
    expect(accessFor(method, path)).toBe('signed-in');
  });

  it('keeps everything under /api/admin for admins', () => {
    expect(accessFor('GET', '/api/admin/orders')).toBe('admin');
    expect(accessFor('GET', '/api/admin/system')).toBe('admin');
    expect(accessFor('POST', '/api/admin/queues/payment.events.dlq/replay')).toBe('admin');
    expect(accessFor('GET', '/api/admin')).toBe('admin');
  });

  it('leaves paths outside /api alone', () => {
    expect(accessFor('GET', '/health/ready')).toBe('none');
    expect(accessFor('GET', '/apix')).toBe('none');
  });
});

describe('path helpers', () => {
  it('strips the query string', () => {
    expect(pathOf('/api/orders?page=2')).toBe('/api/orders');
  });

  it('flags paths that try to escape their prefix', () => {
    expect(isSuspiciousPath('/api/restaurants/../admin/orders')).toBe(true);
    expect(isSuspiciousPath('/api/restaurants/%2e%2e/admin')).toBe(true);
    expect(isSuspiciousPath('/api/restaurants/a%2Fb')).toBe(true);
    expect(isSuspiciousPath('/api/restaurants/a\\b')).toBe(true);
    expect(isSuspiciousPath('/api/restaurants/./x')).toBe(true);
    expect(isSuspiciousPath('/api/restaurants/pizza-bar')).toBe(false);
  });

  it('only treats photo upload posts as photo uploads', () => {
    expect(isPhotoUpload('POST', '/api/partner/restaurant/photo')).toBe(true);
    expect(isPhotoUpload('POST', '/api/partner/menu/items/3e0b2a4d/photo')).toBe(true);
    expect(isPhotoUpload('DELETE', '/api/partner/restaurant/photo')).toBe(false);
    expect(isPhotoUpload('PATCH', '/api/partner/menu/items/3e0b2a4d/photo')).toBe(false);
    expect(isPhotoUpload('POST', '/api/partner/menu/items/3e0b2a4d')).toBe(false);
    expect(isPhotoUpload('POST', '/api/partner/menu/items/a/b/photo')).toBe(false);
    expect(isPhotoUpload('POST', '/api/partner/restaurant/photo/extra')).toBe(false);
    expect(isPhotoUpload('POST', '/api/orders/photo')).toBe(false);
  });

  it('only treats sign-in and sign-up posts as credential routes', () => {
    expect(isCredentialRoute('POST', '/api/auth/login')).toBe(true);
    expect(isCredentialRoute('POST', '/api/auth/register')).toBe(true);
    expect(isCredentialRoute('POST', '/api/auth/refresh')).toBe(false);
    expect(isCredentialRoute('GET', '/api/auth/login')).toBe(false);
  });
});
