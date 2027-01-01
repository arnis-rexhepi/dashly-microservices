// Package httpx holds the HTTP plumbing shared by the Go services: routing with
// metrics and tracing, JSON helpers, consistent errors, health checks and a server.
package httpx

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strings"

	"dashly/kit/logx"
)

// ErrorBody is the error shape every service returns: {"error": {...}}.
type ErrorBody struct {
	Error ErrorDetail `json:"error"`
}

// ErrorDetail explains what went wrong in a way the frontend can act on.
type ErrorDetail struct {
	Code      string            `json:"code"`
	Message   string            `json:"message"`
	Fields    map[string]string `json:"fields,omitempty"`
	RequestID string            `json:"requestId,omitempty"`
}

// JSON writes v as a JSON response with the given status.
func JSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if v != nil {
		_ = json.NewEncoder(w).Encode(v)
	}
}

// Error writes a JSON error with a stable machine-readable code.
func Error(w http.ResponseWriter, r *http.Request, status int, code, message string) {
	JSON(w, status, ErrorBody{Error: ErrorDetail{Code: code, Message: message, RequestID: logx.RequestID(r.Context())}})
}

// ValidationError writes a 422 listing the problems per field.
func ValidationError(w http.ResponseWriter, r *http.Request, fields map[string]string) {
	JSON(w, http.StatusUnprocessableEntity, ErrorBody{Error: ErrorDetail{
		Code: "validation_failed", Message: "Some fields are invalid.", Fields: fields,
		RequestID: logx.RequestID(r.Context()),
	}})
}

// InternalError logs the real cause and returns a generic 500, so internals never leak.
func InternalError(w http.ResponseWriter, r *http.Request, log *slog.Logger, err error) {
	log.ErrorContext(r.Context(), "request failed", "error", err, "path", r.URL.Path)
	Error(w, r, http.StatusInternalServerError, "internal_error", "Something went wrong on our side.")
}

// ReadJSON decodes the request body into dst. When the body is unusable it writes a
// 400 with the code "bad_request" and returns false, so every service reports a
// bad body the same way and the handler only has to return.
func ReadJSON(w http.ResponseWriter, r *http.Request, dst any) bool {
	if err := Decode(r, dst); err != nil {
		Error(w, r, http.StatusBadRequest, "bad_request", err.Error())
		return false
	}
	return true
}

// OpenAPI serves an embedded OpenAPI document, usually at GET /openapi.json.
func OpenAPI(doc []byte) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(doc)
	}
}

// maxBodyBytes caps request bodies so a client cannot exhaust memory.
const maxBodyBytes = 1 << 20

// Decode reads a JSON body into dst and rejects unknown fields and trailing data.
func Decode(r *http.Request, dst any) error {
	body := http.MaxBytesReader(nil, r.Body, maxBodyBytes)
	dec := json.NewDecoder(body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		var syntax *json.SyntaxError
		var typeErr *json.UnmarshalTypeError
		var tooLarge *http.MaxBytesError
		switch {
		case errors.Is(err, io.EOF):
			return errors.New("request body is empty")
		case errors.As(err, &syntax):
			return fmt.Errorf("malformed JSON at position %d", syntax.Offset)
		case errors.As(err, &typeErr):
			return fmt.Errorf("field %q has the wrong type", typeErr.Field)
		case errors.As(err, &tooLarge):
			return errors.New("request body is too large")
		case strings.HasPrefix(err.Error(), "json: unknown field"):
			return fmt.Errorf("unknown field %s", strings.TrimPrefix(err.Error(), "json: unknown field "))
		default:
			return errors.New("could not read request body")
		}
	}
	if dec.More() {
		return errors.New("request body must contain one JSON object")
	}
	return nil
}
