package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestClosedOrchestrationDelegatesToRust(t *testing.T) {
	rust := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			t.Errorf("expected POST to Rust, got %s", r.Method)
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"dossiers":[]}`))
	}))
	defer rust.Close()
	t.Setenv("RUST_CLOSED_URL", rust.URL+"/closed")

	router := NewRouter(nil, nil, nil, nil)
	req := httptest.NewRequest(http.MethodPost, "/api/closed", bytes.NewBufferString(`{"repository":"x/y"}`))
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	if rec.Header().Get("X-Orchestrator") != "napier-go-backend" {
		t.Fatal("missing orchestrator provenance header")
	}
	var body map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("response must be JSON: %v", err)
	}
	if _, ok := body["dossiers"]; !ok {
		t.Fatalf("missing dossiers in response: %v", body)
	}
}
