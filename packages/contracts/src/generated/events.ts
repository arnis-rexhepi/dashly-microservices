/* Generated from schemas/ by `pnpm generate`. Do not edit by hand. */

export type Uuid = string;

export type Timestamp = string;

/**
 * ISO 4217 currency code.
 */
export type Currency = string;

/**
 * Money in the currency's smallest unit (for EUR that is cents).
 */
export type MinorAmount = number;

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface Address {
  line: string;
  location: GeoPoint;
  notes?: string;
}

export type UserRole = 'customer' | 'restaurant' | 'courier' | 'admin';

export type OrderStatus =
  | 'pending_payment'
  | 'paid'
  | 'preparing'
  | 'ready_for_pickup'
  | 'picked_up'
  | 'delivered'
  | 'cancelled';

export type CancellationReason =
  | 'payment_timeout'
  | 'customer_cancelled'
  | 'restaurant_rejected'
  | 'restaurant_timeout'
  | 'no_courier_found';

/**
 * The restaurant accepted the order: find a courier for it.
 */
export interface DeliveryAssignmentRequestedV1 {
  orderId: Uuid;
  customerId: Uuid;
  restaurantId: Uuid;
  restaurantName: string;
  pickup: Address;
  dropoff: Address;
  /**
   * When the restaurant expects the food to be ready.
   */
  readyBy: Timestamp;
  orderTotal?: MinorAmount;
  currency?: Currency;
}

/**
 * A courier accepted the delivery.
 */
export interface DeliveryCourierAssignedV1 {
  deliveryId: Uuid;
  orderId: Uuid;
  courierId: Uuid;
  courierName: string;
  vehicle: 'bicycle' | 'scooter' | 'car';
  estimatedDeliveryAt: Timestamp;
}

/**
 * A delivery was offered to one courier, who must answer before it expires.
 */
export interface DeliveryCourierOfferedV1 {
  deliveryId: Uuid;
  orderId: Uuid;
  courierId: Uuid;
  restaurantName: string;
  pickup: Address;
  dropoff: Address;
  distanceMeters: number;
  expiresAt: Timestamp;
}

/**
 * The courier handed the food to the customer.
 */
export interface DeliveryDeliveredV1 {
  deliveryId: Uuid;
  orderId: Uuid;
  courierId: Uuid;
  deliveredAt: Timestamp;
}

/**
 * A courier position. Sent often and not stored, so it skips the outbox: losing one is harmless.
 */
export interface DeliveryLocationUpdatedV1 {
  courierId: Uuid;
  orderId?: Uuid;
  deliveryId?: Uuid;
  location: GeoPoint;
  heading?: number;
  etaSeconds?: number;
  recordedAt: Timestamp;
}

/**
 * No courier took the delivery in time. Triggers a refund.
 */
export interface DeliveryNoCourierFoundV1 {
  deliveryId: Uuid;
  orderId: Uuid;
  attempts: number;
}

/**
 * The courier collected the food from the restaurant.
 */
export interface DeliveryPickedUpV1 {
  deliveryId: Uuid;
  orderId: Uuid;
  courierId: Uuid;
  estimatedDeliveryAt: Timestamp;
}

/**
 * The order was cancelled. Every service drops its work for it.
 */
export interface OrderCancelledV1 {
  orderId: Uuid;
  customerId: Uuid;
  restaurantId: Uuid;
  reason: CancellationReason;
  /**
   * True when money was already taken and will be returned.
   */
  refundRequired: boolean;
}

/**
 * A customer placed an order. It now waits for payment.
 */
export interface OrderCreatedV1 {
  orderId: Uuid;
  customerId: Uuid;
  restaurantId: Uuid;
  restaurantName: string;
  /**
   * @minItems 1
   */
  items: [
    {
      menuItemId: Uuid;
      name: string;
      quantity: number;
      unitPrice: MinorAmount;
      notes?: string;
    },
    ...{
      menuItemId: Uuid;
      name: string;
      quantity: number;
      unitPrice: MinorAmount;
      notes?: string;
    }[],
  ];
  subtotal: MinorAmount;
  deliveryFee: MinorAmount;
  serviceFee: MinorAmount;
  discount: MinorAmount;
  total: MinorAmount;
  currency: Currency;
  deliveryAddress: Address;
  pickupAddress: Address;
  paymentDueAt: Timestamp;
}

/**
 * Payment for the order succeeded. The restaurant can now accept or reject it.
 */
export interface OrderPaidV1 {
  orderId: Uuid;
  customerId: Uuid;
  customerName: string;
  restaurantId: Uuid;
  /**
   * @minItems 1
   */
  items: [
    {
      menuItemId: Uuid;
      name: string;
      quantity: number;
      unitPrice: MinorAmount;
      notes?: string;
    },
    ...{
      menuItemId: Uuid;
      name: string;
      quantity: number;
      unitPrice: MinorAmount;
      notes?: string;
    }[],
  ];
  total: MinorAmount;
  currency: Currency;
  deliveryAddress: Address;
  placedAt: Timestamp;
  /**
   * If the restaurant has not answered by then, the order is cancelled and refunded.
   */
  respondBy: Timestamp;
}

/**
 * The order moved to a new status. Drives the live tracking screens.
 */
export interface OrderStatusChangedV1 {
  orderId: Uuid;
  customerId: Uuid;
  restaurantId: Uuid;
  courierId?: Uuid;
  status: OrderStatus;
  previousStatus: OrderStatus;
  changedAt: Timestamp;
  estimatedDeliveryAt?: Timestamp;
  cancellationReason?: CancellationReason;
}

/**
 * Saga compensation: return the money for this order.
 */
export interface PaymentRefundRequestedV1 {
  orderId: Uuid;
  reason: CancellationReason;
}

/**
 * Money for the order was returned to the customer.
 */
export interface PaymentRefundedV1 {
  paymentId: Uuid;
  orderId: Uuid;
  customerId: Uuid;
  amount: MinorAmount;
  currency: Currency;
  reason: CancellationReason;
}

/**
 * The customer paid for the order.
 */
export interface PaymentSucceededV1 {
  paymentId: Uuid;
  orderId: Uuid;
  customerId: Uuid;
  amount: MinorAmount;
  currency: Currency;
  provider: 'stripe' | 'fake';
}

/**
 * A restaurant was added to the platform.
 */
export interface RestaurantCreatedV1 {
  restaurantId: Uuid;
  ownerId: Uuid;
  name: string;
  address: Address;
}

/**
 * The restaurant accepted the order and started preparing it.
 */
export interface RestaurantOrderAcceptedV1 {
  orderId: Uuid;
  restaurantId: Uuid;
  prepTimeMinutes: number;
  readyBy: Timestamp;
}

/**
 * The food is packed and waiting for the courier.
 */
export interface RestaurantOrderReadyV1 {
  orderId: Uuid;
  restaurantId: Uuid;
}

/**
 * The restaurant declined the order.
 */
export interface RestaurantOrderRejectedV1 {
  orderId: Uuid;
  restaurantId: Uuid;
  reason: string;
}

/**
 * A new account was created.
 */
export interface UserRegisteredV1 {
  userId: Uuid;
  email: string;
  name: string;
  role: UserRole;
}
