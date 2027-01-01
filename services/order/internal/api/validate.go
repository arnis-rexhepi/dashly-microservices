package api

import (
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"
)

// Limits on a checkout request.
const (
	maxLines         = 50
	maxQuantity      = 50
	maxItemNotes     = 200
	maxAddressLine   = 200
	maxAddressNotes  = 300
	maxPromoCode     = 32
	maxIdempotentKey = 200
)

// validateCheckout checks a checkout request and returns the problems per field.
// An empty map means the request is valid.
func validateCheckout(r checkoutRequest) map[string]string {
	fields := map[string]string{}
	if !isUUID(r.RestaurantID) {
		fields["restaurantId"] = "must be a valid id"
	}

	switch {
	case len(r.Items) == 0:
		fields["items"] = "add at least one item"
	case len(r.Items) > maxLines:
		fields["items"] = fmt.Sprintf("must have at most %d different items", maxLines)
	}
	seen := map[string]bool{}
	for i, it := range r.Items {
		key := fmt.Sprintf("items.%d", i)
		switch {
		case !isUUID(it.MenuItemID):
			fields[key+".menuItemId"] = "must be a valid id"
		case seen[strings.ToLower(it.MenuItemID)]:
			fields[key+".menuItemId"] = "is listed more than once; change the quantity instead"
		}
		seen[strings.ToLower(it.MenuItemID)] = true
		if it.Quantity < 1 || it.Quantity > maxQuantity {
			fields[key+".quantity"] = fmt.Sprintf("must be between 1 and %d", maxQuantity)
		}
		if utf8.RuneCountInString(it.Notes) > maxItemNotes {
			fields[key+".notes"] = fmt.Sprintf("must be at most %d characters", maxItemNotes)
		}
	}

	if a := r.DeliveryAddress; a == nil {
		fields["deliveryAddress"] = "is required"
	} else {
		line := strings.TrimSpace(a.Line)
		switch {
		case line == "":
			fields["deliveryAddress.line"] = "is required"
		case utf8.RuneCountInString(line) > maxAddressLine:
			fields["deliveryAddress.line"] = fmt.Sprintf("must be at most %d characters", maxAddressLine)
		}
		if a.Location == nil {
			fields["deliveryAddress.location"] = "is required"
		} else {
			if a.Location.Lat < -90 || a.Location.Lat > 90 {
				fields["deliveryAddress.location.lat"] = "must be between -90 and 90"
			}
			if a.Location.Lng < -180 || a.Location.Lng > 180 {
				fields["deliveryAddress.location.lng"] = "must be between -180 and 180"
			}
		}
		if utf8.RuneCountInString(a.Notes) > maxAddressNotes {
			fields["deliveryAddress.notes"] = fmt.Sprintf("must be at most %d characters", maxAddressNotes)
		}
	}

	if utf8.RuneCountInString(r.PromoCode) > maxPromoCode {
		fields["promoCode"] = fmt.Sprintf("must be at most %d characters", maxPromoCode)
	}
	return fields
}

// normalize trims free text so the stored order and the idempotency hash do
// not depend on stray spaces.
func (r *checkoutRequest) normalize() {
	r.RestaurantID = strings.ToLower(strings.TrimSpace(r.RestaurantID))
	r.PromoCode = strings.TrimSpace(r.PromoCode)
	for i := range r.Items {
		r.Items[i].MenuItemID = strings.ToLower(strings.TrimSpace(r.Items[i].MenuItemID))
		r.Items[i].Notes = strings.TrimSpace(r.Items[i].Notes)
	}
	if a := r.DeliveryAddress; a != nil {
		a.Line = strings.TrimSpace(a.Line)
		a.Notes = strings.TrimSpace(a.Notes)
	}
}

// validIdempotencyKey accepts printable ASCII keys such as UUIDs.
func validIdempotencyKey(key string) bool {
	if key == "" || len(key) > maxIdempotentKey {
		return false
	}
	for _, c := range key {
		if c < 0x21 || c > 0x7e {
			return false
		}
	}
	return true
}

func isUUID(s string) bool {
	_, err := uuid.Parse(s)
	return err == nil && len(s) == 36
}
