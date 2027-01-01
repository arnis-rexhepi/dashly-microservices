package httpx

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestDecodeRejectsBadBodies(t *testing.T) {
	type body struct {
		Name string `json:"name"`
	}
	cases := map[string]string{
		"empty":         "",
		"malformed":     `{"name":`,
		"unknown field": `{"name":"a","admin":true}`,
		"two objects":   `{"name":"a"}{"name":"b"}`,
		"wrong type":    `{"name":5}`,
	}
	for name, raw := range cases {
		t.Run(name, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(raw))
			var b body
			if err := Decode(r, &b); err == nil {
				t.Fatal("expected an error")
			}
		})
	}
	r := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(`{"name":"ok"}`))
	var b body
	if err := Decode(r, &b); err != nil || b.Name != "ok" {
		t.Fatalf("valid body failed: %v", err)
	}
}

func TestRouterSetsRequestIDAndHealth(t *testing.T) {
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	rt := NewRouter("test", log)
	rt.RegisterHealth("1.0.0", map[string]Check{
		"db":     func(context.Context) error { return nil },
		"broker": func(context.Context) error { return errors.New("down") },
	})
	srv := httptest.NewServer(rt.Handler())
	defer srv.Close()

	req, _ := http.NewRequest(http.MethodGet, srv.URL+"/health/ready", nil)
	req.Header.Set("X-Request-ID", "req-123456789")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusServiceUnavailable {
		t.Fatalf("status %d, want 503 when a check fails", resp.StatusCode)
	}
	if got := resp.Header.Get("X-Request-ID"); got != "req-123456789" {
		t.Fatalf("request id %q was not kept", got)
	}
	var body HealthResponse
	_ = json.NewDecoder(resp.Body).Decode(&body)
	if body.Checks["db"].Status != "up" || body.Checks["broker"].Status != "down" {
		t.Fatalf("unexpected checks %+v", body.Checks)
	}
}

func TestReadJSONWritesOneErrorCode(t *testing.T) {
	var dst struct {
		Name string `json:"name"`
	}
	w := httptest.NewRecorder()
	r := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(`{"name":`))
	if ReadJSON(w, r, &dst) {
		t.Fatal("a malformed body must be rejected")
	}
	var body ErrorBody
	_ = json.NewDecoder(w.Body).Decode(&body)
	if w.Code != http.StatusBadRequest || body.Error.Code != "bad_request" {
		t.Fatalf("got %d %q, want 400 bad_request", w.Code, body.Error.Code)
	}

	w = httptest.NewRecorder()
	r = httptest.NewRequest(http.MethodPost, "/", strings.NewReader(`{"name":"ok"}`))
	if !ReadJSON(w, r, &dst) || dst.Name != "ok" {
		t.Fatal("a valid body must be read")
	}
}

func TestParsePage(t *testing.T) {
	parse := func(query string) (PageRequest, map[string]string) {
		return ParsePage(httptest.NewRequest(http.MethodGet, "/items?"+query, nil), 20, 100)
	}
	if req, fields := parse(""); len(fields) != 0 || req != (PageRequest{Page: 1, PageSize: 20}) {
		t.Fatalf("defaults: %+v %v", req, fields)
	}
	req, fields := parse("page=3&pageSize=50")
	if len(fields) != 0 || req != (PageRequest{Page: 3, PageSize: 50}) || req.Offset() != 100 {
		t.Fatalf("values: %+v %v offset %d", req, fields, req.Offset())
	}
	for _, bad := range []string{"page=0", "page=x", "page=10001", "pageSize=0", "pageSize=101", "pageSize=1.5"} {
		if _, fields := parse(bad); len(fields) != 1 {
			t.Errorf("%s: want one field error, got %v", bad, fields)
		}
	}
}

func TestNewPageNeverHasNullItems(t *testing.T) {
	raw, _ := json.Marshal(NewPage[string](nil, PageRequest{Page: 1, PageSize: 20}, 0))
	if string(raw) != `{"items":[],"page":1,"pageSize":20,"total":0}` {
		t.Fatalf("got %s", raw)
	}
}

func TestHealthcheck(t *testing.T) {
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	rt := NewRouter("test", log)
	rt.RegisterHealth("1.0.0", nil)
	srv := httptest.NewServer(rt.Handler())
	defer srv.Close()
	port := srv.URL[strings.LastIndex(srv.URL, ":")+1:]
	if code := Healthcheck(port); code != 0 {
		t.Fatalf("exit code %d for a live server", code)
	}
	srv.Close()
	if code := Healthcheck(port); code != 1 {
		t.Fatalf("exit code %d for a stopped server", code)
	}
}
