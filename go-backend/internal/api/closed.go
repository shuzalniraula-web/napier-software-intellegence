package api

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"time"
)

// handleClosed is the Go orchestration boundary for closed-issue
// intelligence: it delegates the deterministic dossier computation to the
// Rust engine. Go owns routing; Rust owns every verdict. No LLM.
func (r *Router) handleClosed(w http.ResponseWriter, req *http.Request) {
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
	target := os.Getenv("RUST_CLOSED_URL")
	if target == "" {
		target = "http://127.0.0.1:8080/closed"
	}
	upstream, err := http.NewRequestWithContext(req.Context(), http.MethodPost, target, bytes.NewReader(body))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "invalid Rust closed URL")
		return
	}
	upstream.Header.Set("Content-Type", "application/json")

	client := &http.Client{Timeout: 30 * time.Second}
	res, err := client.Do(upstream)
	if err != nil {
		writeError(w, http.StatusBadGateway, "Rust closed-issue engine unreachable")
		return
	}
	defer res.Body.Close()
	payload, err := io.ReadAll(io.LimitReader(res.Body, 8<<20))
	if err != nil {
		writeError(w, http.StatusBadGateway, "could not read Rust closed-issue response")
		return
	}
	tail := string(payload)
	if len(tail) > 4000 {
		tail = tail[len(tail)-4000:]
	}
	if !json.Valid(payload) {
		writeJSON(w, res.StatusCode, map[string]any{
			"error":          "Rust closed-issue engine returned a non-JSON response",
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
