package api

import (
	"net/http"

	"nykst-go-backend/internal/job"
	"nykst-go-backend/internal/rustclient"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
)

type Router struct {
	orchestrator *job.Orchestrator
	pool         *pgxpool.Pool
	rdb          *redis.Client
	rustClient   *rustclient.Client
}

func NewRouter(orchestrator *job.Orchestrator, pool *pgxpool.Pool, rdb *redis.Client) *http.ServeMux {
	mux := http.NewServeMux()

	r := &Router{
		orchestrator: orchestrator,
		pool:         pool,
		rdb:          rdb,
	}

	mux.HandleFunc("/health", r.handleHealth)
	mux.HandleFunc("/api/self/jobs/heal", r.handleSelfHeal)
	mux.HandleFunc("/api/team/workspaces/", r.handleWorkspaceJobs)

	return mux
}

func (r *Router) handleHealth(w http.ResponseWriter, req *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	w.Write([]byte(`{"status":"ok"}`))
}

func (r *Router) handleSelfHeal(w http.ResponseWriter, req *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	w.Write([]byte(`{"status":"enqueued"}`))
}

func (r *Router) handleWorkspaceJobs(w http.ResponseWriter, req *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	w.Write([]byte(`{"status":"enqueued"}`))
}
