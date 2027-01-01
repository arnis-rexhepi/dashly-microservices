import type { RestaurantOrderRow } from '../db/schema.js';
import type { RestaurantOrderDto } from './dto/board.dto.js';

/** Turns a board row into the `RestaurantOrder` the dashboard shows. */
export function toBoardOrder(row: RestaurantOrderRow): RestaurantOrderDto {
  return {
    orderId: row.orderId,
    status: row.status,
    customerName: row.customerName,
    items: row.items,
    total: row.total,
    currency: row.currency,
    deliveryAddress: row.deliveryAddress,
    placedAt: row.placedAt.toISOString(),
    respondBy: row.respondBy.toISOString(),
    ...(row.readyBy ? { readyBy: row.readyBy.toISOString() } : {}),
    ...(row.courierName && row.courierVehicle
      ? { courier: { name: row.courierName, vehicle: row.courierVehicle } }
      : {}),
    ...(row.cancellationReason ? { cancellationReason: row.cancellationReason } : {}),
  };
}
