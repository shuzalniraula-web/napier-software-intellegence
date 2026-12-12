package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestDepthOrchestrationDelegatesToRust(t *testing.T) {
	rust := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			t.Errorf("expected POST to Rust, got %s", r.Method)
		}
		if got := r.Header.Get("Content-Type"); got != "application/json" {
			t.Errorf("expected JSON content type, got %q", got)
		}
		buf := new(bytes.Buffer)
		_, _ = buf.ReadFrom(r.Body)
		if buf.String() != `{"repository":"x/y"}` {
			t.Errorf("unexpected forwarded body: %q", buf.String())
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"depths":[]}`))
	}))
	defer rust.Close()
	t.Setenv("RUST_DEPTH_URL", rust.URL+"/depth")

	router := NewRouter(nil, nil, nil, nil)
	req := httptest.NewRequest(http.MethodPost, "/api/depth", bytes.NewBufferString(`{"repository":"x/y"}`))
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	if rec.Header().Get("X-Orchestrator") != "napier-go-backend" {
		t.Fatal("missing orchestrator provenance header")
	}
	if rec.Body.String() != `{"depths":[]}` {
		t.Fatalf("unexpected response: %q", rec.Body.String())
	}
}

func TestDepthWrapsPlainTextRustErrorAsJSON(t *testing.T) {
	rust := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain")
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte("Failed to parse the request body as JSON: unexpected end of hex escape"))
	}))
	defer rust.Close()
	t.Setenv("RUST_DEPTH_URL", rust.URL+"/depth")

	router := NewRouter(nil, nil, nil, nil)
	req := httptest.NewRequest(http.MethodPost, "/api/depth", bytes.NewBufferString(`{"repository":"x/y"}`))
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400, got %d", rec.Code)
	}
	if got := rec.Header().Get("Content-Type"); got != "application/json" {
		t.Fatalf("expected JSON content type, got %q", got)
	}
	var body map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("response must be JSON: %v; body=%q", err, rec.Body.String())
	}
	if body["error"] != "Rust depth engine returned a non-JSON response" {
		t.Fatalf("unexpected error: %v", body["error"])
	}
	if body["upstreamStatus"] != float64(http.StatusBadRequest) {
		t.Fatalf("missing upstream status: %v", body["upstreamStatus"])
	}
}

func TestDepthRejectsNonPost(t *testing.T) {
	router := NewRouter(nil, nil, nil, nil)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/depth", nil))
	if rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("expected 405, got %d", rec.Code)
	}
}
