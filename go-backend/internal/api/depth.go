package api

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"time"
)

// writeJSON writes a compact JSON body with the right content type. It keeps
// the whole orchestration chain JSON-only, so a plain-text 400 from Rust can
// never surface as "non-JSON response" several hops later.
func writeJSON(w http.ResponseWriter, status int, payload any) {
	body, err := json.Marshal(payload)
	if err != nil {
		body = []byte(`{"error":"could not encode orchestrator response"}`)
		status = http.StatusInternalServerError
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_, _ = w.Write(body)
}

func writeError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, map[string]any{
		"error":        message,
		"orchestrator": "napier-go-backend",
	})
}

// handleDepth is the Go orchestration boundary for issue depth: it accepts
// the stored-analysis payload from the TypeScript worker (via the Fly
// native server) and delegates the actual deterministic computation to the
// Rust engine. Go owns routing/retries/placement; Rust owns every verdict.
// No LLM is involved on this path.
func (r *Router) handleDepth(w http.ResponseWriter, req *http.Request) {
	if req.Method != http.MethodPost {
		w.Header().Set("Allow", http.MethodPost)
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}

	body, err := io.ReadAll(io.LimitReader(req.Body, 8<<20))
	if err != nil {
		writeError(w, http.StatusBadRequest, "could not read request body")
		return
	}

	target := os.Getenv("RUST_DEPTH_URL")
	if target == "" {
		target = "http://127.0.0.1:8080/depth"
	}

	upstream, err := http.NewRequestWithContext(req.Context(), http.MethodPost, target, bytes.NewReader(body))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "invalid Rust depth URL")
		return
	}
	upstream.Header.Set("Content-Type", "application/json")

	client := &http.Client{Timeout: 30 * time.Second}
	res, err := client.Do(upstream)
	if err != nil {
		writeError(w, http.StatusBadGateway, "Rust depth engine unreachable")
		return
	}
	defer res.Body.Close()

	payload, err := io.ReadAll(io.LimitReader(res.Body, 8<<20))
	if err != nil {
		writeError(w, http.StatusBadGateway, "could not read Rust depth response")
		return
	}

	tail := string(payload)
	if len(tail) > 4000 {
		tail = tail[len(tail)-4000:]
	}
	if !json.Valid(payload) {
		writeJSON(w, res.StatusCode, map[string]any{
			"error":          "Rust depth engine returned a non-JSON response",
			"upstreamStatus": res.StatusCode,
			"contentType":    res.Header.Get("Content-Type"),
			"bodyTail":       tail,
			"orchestrator":   "napier-go-backend",
		})
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("X-Orchestrator", "napier-go-backend")
	w.WriteHeader(res.StatusCode)
	_, _ = w.Write(payload)
}
