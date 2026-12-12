package api

import (
	"encoding/json"
	"net/http"

	"nykst-go-backend/internal/job"
	"nykst-go-backend/internal/mcp"
	"nykst-go-backend/internal/rustclient"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
)

type Router struct {
	orchestrator *job.Orchestrator
	mcp          *mcp.Service
	pool         *pgxpool.Pool
	rdb          *redis.Client
	rustClient   *rustclient.Client
}

func NewRouter(orchestrator *job.Orchestrator, pool *pgxpool.Pool, rdb *redis.Client, rust *rustclient.Client) *http.ServeMux {
	mux := http.NewServeMux()

	r := &Router{
		orchestrator: orchestrator,
		mcp:          mcp.NewService(rust, orchestrator),
		pool:         pool,
		rdb:          rdb,
		rustClient:   rust,
	}

	mux.HandleFunc("/health", r.handleHealth)
	mux.HandleFunc("/api/self/jobs/heal", r.handleSelfHeal)
	mux.HandleFunc("/api/team/workspaces/", r.handleWorkspaceJobs)
	mux.HandleFunc("/api/mcp/analyze", r.handleMcpAnalyze)
	mux.HandleFunc("/api/depth", r.handleDepth)
	mux.HandleFunc("/api/closed", r.handleClosed)

	return mux
}

func (r *Router) handleHealth(w http.ResponseWriter, req *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(map[string]string{"status": "ok"})
}

func (r *Router) handleSelfHeal(w http.ResponseWriter, req *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusAccepted)
	_ = json.NewEncoder(w).Encode(map[string]string{"status": "enqueued"})
}

func (r *Router) handleWorkspaceJobs(w http.ResponseWriter, req *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusAccepted)
	_ = json.NewEncoder(w).Encode(map[string]string{"status": "enqueued"})
}

// handleMcpAnalyze routes agent analysis requests through the MCP service to
// the Rust engine — the Go backend is the orchestration boundary.
func (r *Router) handleMcpAnalyze(w http.ResponseWriter, req *http.Request) {
	var body struct {
		Files []string `json:"files"`
	}
	if err := json.NewDecoder(req.Body).Decode(&body); err != nil {
		http.Error(w, `{"error":"invalid JSON body"}`, http.StatusBadRequest)
		return
	}

	result, err := r.mcp.Analyze(req.Context(), &mcp.AnalyzeRequest{Files: body.Files})
	if err != nil {
		http.Error(w, `{"error":"analysis failed"}`, http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(result)
}
