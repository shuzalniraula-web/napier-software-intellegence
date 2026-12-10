package job

import (
	"context"
	"fmt"
	"log"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
	"nykst-go-backend/internal/rustclient"
)

type Job struct {
	ID          string
	WorkspaceID string
	Repository  string
	Status      string // pending, running, done, failed
	Error       string
	CreatedAt   string
	UpdatedAt   string
}

type Orchestrator struct {
	pool     *pgxpool.Pool
	rdb      *redis.Client
	rust     *rustclient.Client
}

func NewOrchestrator(pool *pgxpool.Pool, rdb *redis.Client, rust *rustclient.Client) *Orchestrator {
	return &Orchestrator{pool: pool, rdb: rdb, rust: rust}
}

func (o *Orchestrator) ProcessJobs(ctx context.Context) {
	log.Println("Job processor started")
	for {
		select {
		case <-ctx.Done():
			log.Println("Job processor stopping")
			return
		default:
			// In production, this would poll Supabase for pending jobs
			// and dispatch them to the Rust engine.
			time.Sleep(5 * time.Second)
		}
	}
}

func (o *Orchestrator) EnqueueRepoAnalysis(workspaceID, repository, userID string) (string, error) {
	id := fmt.Sprintf("job-%s-%d", workspaceID, time.Now().UnixNano())

	_, err := o.pool.Exec(context.Background(),
		`INSERT INTO nykst_worker_jobs (id, workspace_id, repository, status, attempts, created_at, updated_at)
		 VALUES ($1, $2, $3, 'pending', 0, $4, $5)`,
		id, workspaceID, repository, time.Now(), time.Now(),
	)
	if err != nil {
		return "", fmt.Errorf("failed to insert job: %w", err)
	}

	return id, nil
}
