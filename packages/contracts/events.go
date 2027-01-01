package contracts

import "time"

// Message names. The schema for each lives in schemas/events/<name>.v1.json.
const (
	UserRegistered              = "user.registered"
	RestaurantCreated           = "restaurant.created"
	OrderCreated                = "order.created"
	OrderPaid                   = "order.paid"
	OrderStatusChanged          = "order.status_changed"
	OrderCancelled              = "order.cancelled"
	PaymentRefundRequested      = "payment.refund_requested"
	DeliveryAssignmentRequested = "delivery.assignment_requested"
	PaymentSucceeded            = "payment.succeeded"
	PaymentRefunded             = "payment.refunded"
	RestaurantOrderAccepted     = "restaurant.order_accepted"
	RestaurantOrderRejected     = "restaurant.order_rejected"
	RestaurantOrderReady        = "restaurant.order_ready"
	DeliveryCourierOffered      = "delivery.courier_offered"
	DeliveryCourierAssigned     = "delivery.courier_assigned"
	DeliveryNoCourierFound      = "delivery.no_courier_found"
	DeliveryPickedUp            = "delivery.picked_up"
	DeliveryDelivered           = "delivery.delivered"
	DeliveryLocationUpdated     = "delivery.location_updated"
)

// GeoPoint is a latitude and longitude pair.
type GeoPoint struct {
	Lat float64 `json:"lat"`
	Lng float64 `json:"lng"`
}

// Address is a human readable address with its map position.
type Address struct {
	Line     string   `json:"line"`
	Location GeoPoint `json:"location"`
	Notes    string   `json:"notes,omitempty"`
}

// LineItem is one priced row of an order.
type LineItem struct {
	MenuItemID string `json:"menuItemId"`
	Name       string `json:"name"`
	Quantity   int    `json:"quantity"`
	UnitPrice  int64  `json:"unitPrice"`
	Notes      string `json:"notes,omitempty"`
}

// UserRegisteredV1 is published by auth when an account is created.
type UserRegisteredV1 struct {
	UserID string `json:"userId"`
	Email  string `json:"email"`
	Name   string `json:"name"`
	Role   string `json:"role"`
}

// OrderCreatedV1 is published when a customer places an order.
type OrderCreatedV1 struct {
	OrderID         string     `json:"orderId"`
	CustomerID      string     `json:"customerId"`
	RestaurantID    string     `json:"restaurantId"`
	RestaurantName  string     `json:"restaurantName"`
	Items           []LineItem `json:"items"`
	Subtotal        int64      `json:"subtotal"`
	DeliveryFee     int64      `json:"deliveryFee"`
	ServiceFee      int64      `json:"serviceFee"`
	Discount        int64      `json:"discount"`
	Total           int64      `json:"total"`
	Currency        string     `json:"currency"`
	DeliveryAddress Address    `json:"deliveryAddress"`
	PickupAddress   Address    `json:"pickupAddress"`
	PaymentDueAt    time.Time  `json:"paymentDueAt"`
}

// OrderPaidV1 tells the restaurant a paid order is waiting for an answer.
type OrderPaidV1 struct {
	OrderID         string     `json:"orderId"`
	CustomerID      string     `json:"customerId"`
	CustomerName    string     `json:"customerName"`
	RestaurantID    string     `json:"restaurantId"`
	Items           []LineItem `json:"items"`
	Total           int64      `json:"total"`
	Currency        string     `json:"currency"`
	DeliveryAddress Address    `json:"deliveryAddress"`
	PlacedAt        time.Time  `json:"placedAt"`
	RespondBy       time.Time  `json:"respondBy"`
}

// OrderStatusChangedV1 is published on every order status change.
type OrderStatusChangedV1 struct {
	OrderID             string     `json:"orderId"`
	CustomerID          string     `json:"customerId"`
	RestaurantID        string     `json:"restaurantId"`
	CourierID           string     `json:"courierId,omitempty"`
	Status              string     `json:"status"`
	PreviousStatus      string     `json:"previousStatus"`
	ChangedAt           time.Time  `json:"changedAt"`
	EstimatedDeliveryAt *time.Time `json:"estimatedDeliveryAt,omitempty"`
	CancellationReason  string     `json:"cancellationReason,omitempty"`
}

// OrderCancelledV1 tells every service to drop its work for the order.
type OrderCancelledV1 struct {
	OrderID        string `json:"orderId"`
	CustomerID     string `json:"customerId"`
	RestaurantID   string `json:"restaurantId"`
	Reason         string `json:"reason"`
	RefundRequired bool   `json:"refundRequired"`
}

// PaymentRefundRequestedV1 is the saga's compensation command.
type PaymentRefundRequestedV1 struct {
	OrderID string `json:"orderId"`
	Reason  string `json:"reason"`
}

// DeliveryAssignmentRequestedV1 asks the delivery service to find a courier.
type DeliveryAssignmentRequestedV1 struct {
	OrderID        string    `json:"orderId"`
	CustomerID     string    `json:"customerId"`
	RestaurantID   string    `json:"restaurantId"`
	RestaurantName string    `json:"restaurantName"`
	Pickup         Address   `json:"pickup"`
	Dropoff        Address   `json:"dropoff"`
	ReadyBy        time.Time `json:"readyBy"`
	OrderTotal     int64     `json:"orderTotal,omitempty"`
	Currency       string    `json:"currency,omitempty"`
}

// PaymentSucceededV1 is published when the customer has paid.
type PaymentSucceededV1 struct {
	PaymentID  string `json:"paymentId"`
	OrderID    string `json:"orderId"`
	CustomerID string `json:"customerId"`
	Amount     int64  `json:"amount"`
	Currency   string `json:"currency"`
	Provider   string `json:"provider"`
}

// PaymentRefundedV1 is published when the money went back to the customer.
type PaymentRefundedV1 struct {
	PaymentID  string `json:"paymentId"`
	OrderID    string `json:"orderId"`
	CustomerID string `json:"customerId"`
	Amount     int64  `json:"amount"`
	Currency   string `json:"currency"`
	Reason     string `json:"reason"`
}

// RestaurantOrderAcceptedV1 means the kitchen started preparing the order.
type RestaurantOrderAcceptedV1 struct {
	OrderID         string    `json:"orderId"`
	RestaurantID    string    `json:"restaurantId"`
	PrepTimeMinutes int       `json:"prepTimeMinutes"`
	ReadyBy         time.Time `json:"readyBy"`
}

// RestaurantOrderRejectedV1 means the restaurant declined the order.
type RestaurantOrderRejectedV1 struct {
	OrderID      string `json:"orderId"`
	RestaurantID string `json:"restaurantId"`
	Reason       string `json:"reason"`
}

// RestaurantOrderReadyV1 means the food waits for the courier.
type RestaurantOrderReadyV1 struct {
	OrderID      string `json:"orderId"`
	RestaurantID string `json:"restaurantId"`
}

// DeliveryCourierAssignedV1 means a courier accepted the delivery.
type DeliveryCourierAssignedV1 struct {
	DeliveryID          string    `json:"deliveryId"`
	OrderID             string    `json:"orderId"`
	CourierID           string    `json:"courierId"`
	CourierName         string    `json:"courierName"`
	Vehicle             string    `json:"vehicle"`
	EstimatedDeliveryAt time.Time `json:"estimatedDeliveryAt"`
}

// DeliveryNoCourierFoundV1 means nobody took the delivery in time.
type DeliveryNoCourierFoundV1 struct {
	DeliveryID string `json:"deliveryId"`
	OrderID    string `json:"orderId"`
	Attempts   int    `json:"attempts"`
}

// DeliveryPickedUpV1 means the courier has the food.
type DeliveryPickedUpV1 struct {
	DeliveryID          string    `json:"deliveryId"`
	OrderID             string    `json:"orderId"`
	CourierID           string    `json:"courierId"`
	EstimatedDeliveryAt time.Time `json:"estimatedDeliveryAt"`
}

// DeliveryDeliveredV1 means the customer received the food.
type DeliveryDeliveredV1 struct {
	DeliveryID  string    `json:"deliveryId"`
	OrderID     string    `json:"orderId"`
	CourierID   string    `json:"courierId"`
	DeliveredAt time.Time `json:"deliveredAt"`
}
