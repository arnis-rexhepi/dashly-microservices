package httpx

import (
	"fmt"
	"net/http"
	"strconv"
)

// MaxPage caps the page number so a request cannot ask the database to skip
// millions of rows.
const MaxPage = 10_000

// PageRequest is the page a list endpoint was asked for.
type PageRequest struct {
	Page     int
	PageSize int
}

// Offset is how many rows come before this page.
func (p PageRequest) Offset() int { return (p.Page - 1) * p.PageSize }

// ParsePage reads the page and pageSize query parameters. Missing values mean
// the first page of defaultSize items. Problems come back per field, ready for
// ValidationError, so callers can add checks of their own to the same map.
func ParsePage(r *http.Request, defaultSize, maxSize int) (PageRequest, map[string]string) {
	q := r.URL.Query()
	fields := map[string]string{}
	req := PageRequest{Page: 1, PageSize: defaultSize}
	if v := q.Get("page"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 || n > MaxPage {
			fields["page"] = fmt.Sprintf("must be a whole number from 1 to %d", MaxPage)
		}
		req.Page = n
	}
	if v := q.Get("pageSize"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 || n > maxSize {
			fields["pageSize"] = fmt.Sprintf("must be a whole number from 1 to %d", maxSize)
		}
		req.PageSize = n
	}
	return req, fields
}

// Page is the response of every paginated list.
type Page[T any] struct {
	Items    []T `json:"items"`
	Page     int `json:"page"`
	PageSize int `json:"pageSize"`
	Total    int `json:"total"`
}

// NewPage builds a page response. An empty page has "items": [] rather than null,
// so clients can always loop over it.
func NewPage[T any](items []T, req PageRequest, total int) Page[T] {
	if items == nil {
		items = []T{}
	}
	return Page[T]{Items: items, Page: req.Page, PageSize: req.PageSize, Total: total}
}
