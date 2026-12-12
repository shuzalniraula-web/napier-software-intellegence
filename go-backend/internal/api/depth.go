package api

import (
	"bytes"
	"io"
	"net/http"
	"os"
	"time"
)

// handleDepth is the Go orchestration boundary for issue depth: it accepts
// the stored-analysis payload from the TypeScript worker (via the Fly
// native server) and delegates the actual deterministic computation to the
// Rust engine. Go owns routing/retries/placement; Rust owns every verdict.
// No LLM is involved on this path.
func (r *Router) handleDepth(w http.ResponseWriter, req *http.Request) {
	if req.Method != http.MethodPost {
		w.Header().Set("Allow", http.MethodPost)
		http.Error(w, `{"error":"method not allowed"}`, http.StatusMethodNotAllowed)
		return
	}

	body, err := io.ReadAll(io.LimitReader(req.Body, 8<<20))
	if err != nil {
		http.Error(w, `{"error":"could not read request body"}`, http.StatusBadRequest)
		return
	}

	target := os.Getenv("RUST_DEPTH_URL")
	if target == "" {
		target = "http://127.0.0.1:8080/depth"
	}

	upstream, err := http.NewRequestWithContext(req.Context(), http.MethodPost, target, bytes.NewReader(body))
	if err != nil {
		http.Error(w, `{"error":"invalid Rust depth URL"}`, http.StatusInternalServerError)
		return
	}
	upstream.Header.Set("Content-Type", "application/json")

	client := &http.Client{Timeout: 30 * time.Second}
	res, err := client.Do(upstream)
	if err != nil {
		http.Error(w, `{"error":"Rust depth engine unreachable"}`, http.StatusBadGateway)
		return
	}
	defer res.Body.Close()

	payload, err := io.ReadAll(io.LimitReader(res.Body, 8<<20))
	if err != nil {
		http.Error(w, `{"error":"could not read Rust depth response"}`, http.StatusBadGateway)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("X-Orchestrator", "napier-go-backend")
	w.WriteHeader(res.StatusCode)
	_, _ = w.Write(payload)
}
