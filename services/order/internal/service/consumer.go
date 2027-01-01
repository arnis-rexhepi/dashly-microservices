package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"

	"dashly/contracts"
	"dashly/kit/messaging"
	"dashly/kit/outbox"
	"dashly/order/internal/domain"
	"dashly/order/internal/saga"
	"dashly/order/internal/store"
)

// Queue is the order service's RabbitMQ queue.
const Queue = "order.events"

// consumerName identifies this consumer in the inbox table.
const consumerName = "order.saga"

// ConsumedEvents are the events the saga reacts to.
var ConsumedEvents = []string{
	contracts.PaymentSucceeded,
	contracts.PaymentRefunded,
	contracts.RestaurantOrderAccepted,
	contracts.RestaurantOrderRejected,
	contracts.RestaurantOrderReady,
	contracts.DeliveryCourierAssigned,
	contracts.DeliveryNoCourierFound,
	contracts.DeliveryPickedUp,
	contracts.DeliveryDelivered,
}

// Bindings are the routing keys the queue is bound to.
func Bindings() []string {
	keys := make([]string, len(ConsumedEvents))
	for i, t := range ConsumedEvents {
		keys[i] = contracts.RoutingKey(t, 1)
	}
	return keys
}

// sagaInput is a message translated into the saga's terms.
type sagaInput struct {
	orderID string
	trigger saga.Trigger
	// restaurantID, when set, must be the order's restaurant.
	restaurantID string
	// update copies the data the message carries onto the order. It only runs
	// when the saga accepts the message.
	update func(o *domain.Order)
}

// HandleMessage applies one event to its order. It is safe to call twice with
// the same message: the inbox makes the second call a no-op.
func (s *Service) HandleMessage(ctx context.Context, msg messaging.Message) error {
	in, err := s.toSagaInput(msg.Envelope)
	if err != nil {
		// The schema check already passed, so this message can never succeed.
		return messaging.Permanent(err)
	}

	var done *committed
	err = outbox.HandleOnce(ctx, s.pool, consumerName, msg, func(tx pgx.Tx) error {
		o, err := store.LockOrder(ctx, tx, in.orderID)
		if errors.Is(err, store.ErrNotFound) {
			// The event can overtake the order's own commit, so retry later. If the
			// order really does not exist, the message ends in the dead-letter queue.
			return fmt.Errorf("order %s does not exist (yet): %w", in.orderID, err)
		}
		if err != nil {
			return err
		}
		if in.restaurantID != "" && in.restaurantID != o.RestaurantID {
			return messaging.Permanent(fmt.Errorf("order %s belongs to restaurant %s, not %s",
				o.ID, o.RestaurantID, in.restaurantID))
		}

		d, ok := saga.Decide(o.State(), in.trigger)
		if !ok {
			// Late or out-of-order: the saga is the source of truth, so record the
			// message as handled and leave the order alone.
			s.log.InfoContext(ctx, "message ignored, it does not fit the order's status",
				"order_id", o.ID, "message_type", msg.Envelope.Type, "message_id", msg.Envelope.ID,
				"status", o.Status, "refund_status", o.RefundStatus)
			return nil
		}
		if in.update != nil {
			in.update(&o)
		}
		at := s.clock()
		if err := s.commit(ctx, tx, &o, d, at); err != nil {
			return err
		}
		done = &committed{order: o, decision: d, at: at}
		return nil
	})
	if err != nil {
		return err
	}
	s.report(ctx, done)
	return nil
}

// toSagaInput decodes a message into the order it is about and the saga trigger.
func (s *Service) toSagaInput(env contracts.Envelope) (sagaInput, error) {
	switch env.Type {
	case contracts.PaymentSucceeded:
		d, err := decode[contracts.PaymentSucceededV1](env)
		return sagaInput{orderID: d.OrderID, trigger: saga.PaymentSucceeded, update: func(o *domain.Order) {
			if o.Status == saga.PendingPayment {
				// The restaurant's clock starts when the order is paid.
				respondBy := s.clock().Add(s.cfg.RestaurantResponseTimeout)
				o.RespondBy = &respondBy
			}
		}}, err

	case contracts.PaymentRefunded:
		d, err := decode[contracts.PaymentRefundedV1](env)
		return sagaInput{orderID: d.OrderID, trigger: saga.PaymentRefunded}, err

	case contracts.RestaurantOrderAccepted:
		d, err := decode[contracts.RestaurantOrderAcceptedV1](env)
		return sagaInput{orderID: d.OrderID, trigger: saga.RestaurantAccepted, restaurantID: d.RestaurantID,
			update: func(o *domain.Order) {
				readyBy := d.ReadyBy.UTC()
				o.ReadyBy = &readyBy
			}}, err

	case contracts.RestaurantOrderRejected:
		d, err := decode[contracts.RestaurantOrderRejectedV1](env)
		return sagaInput{orderID: d.OrderID, trigger: saga.RestaurantRejected, restaurantID: d.RestaurantID}, err

	case contracts.RestaurantOrderReady:
		d, err := decode[contracts.RestaurantOrderReadyV1](env)
		return sagaInput{orderID: d.OrderID, trigger: saga.RestaurantReady, restaurantID: d.RestaurantID}, err

	case contracts.DeliveryCourierAssigned:
		d, err := decode[contracts.DeliveryCourierAssignedV1](env)
		return sagaInput{orderID: d.OrderID, trigger: saga.CourierAssigned, update: func(o *domain.Order) {
			o.Courier = &domain.Courier{ID: d.CourierID, Name: d.CourierName, Vehicle: d.Vehicle}
			eta := d.EstimatedDeliveryAt.UTC()
			o.EstimatedDeliveryAt = &eta
		}}, err

	case contracts.DeliveryNoCourierFound:
		d, err := decode[contracts.DeliveryNoCourierFoundV1](env)
		return sagaInput{orderID: d.OrderID, trigger: saga.NoCourierFound}, err

	case contracts.DeliveryPickedUp:
		d, err := decode[contracts.DeliveryPickedUpV1](env)
		return sagaInput{orderID: d.OrderID, trigger: saga.CourierPickedUp, update: func(o *domain.Order) {
			// Keep the courier's name if the assignment arrived first.
			if o.Courier == nil || o.Courier.ID != d.CourierID {
				o.Courier = &domain.Courier{ID: d.CourierID}
			}
			eta := d.EstimatedDeliveryAt.UTC()
			o.EstimatedDeliveryAt = &eta
		}}, err

	case contracts.DeliveryDelivered:
		d, err := decode[contracts.DeliveryDeliveredV1](env)
		return sagaInput{orderID: d.OrderID, trigger: saga.CourierDelivered}, err
	}
	return sagaInput{}, fmt.Errorf("the order service does not handle %s", env.RoutingKey())
}

func decode[T any](env contracts.Envelope) (T, error) {
	var data T
	if err := json.Unmarshal(env.Data, &data); err != nil {
		return data, fmt.Errorf("decode %s: %w", env.RoutingKey(), err)
	}
	return data, nil
}
