package api

import (
	"bytes"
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

func TestDepthRejectsNonPost(t *testing.T) {
	router := NewRouter(nil, nil, nil, nil)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/depth", nil))
	if rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("expected 405, got %d", rec.Code)
	}
}
