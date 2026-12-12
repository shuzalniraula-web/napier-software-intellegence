package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"

	"nykst-go-backend/internal/api"
	"nykst-go-backend/internal/job"
	"nykst-go-backend/internal/rustclient"
)

func main() {
	ctx := context.Background()

	// PostgreSQL connection
	pool, err := pgxpool.New(ctx, os.Getenv("DATABASE_URL"))
	if err != nil {
		log.Fatalf("Unable to connect to database: %v\n", err)
	}
	defer pool.Close()

	// Redis connection
	rdb := redis.NewClient(&redis.Options{
		Addr:     os.Getenv("REDIS_ADDR"),
		Password: os.Getenv("REDIS_PASSWORD"),
		DB:       0,
	})
	defer rdb.Close()

	// Rust engine client
	rustClient, err := rustclient.New(os.Getenv("RUST_ENGINE_ADDR"))
	if err != nil {
		log.Fatalf("Unable to connect to Rust engine: %v\n", err)
	}
	defer rustClient.Close()

	// Job orchestrator
	orchestrator := job.NewOrchestrator(pool, rdb, rustClient)

	// Start background job processor
	go orchestrator.ProcessJobs(ctx)

	// HTTP API server — MCP, jobs, health and orchestration are served here.
	// PORT is honoured so the backend can run as a sidecar next to the Rust
	// server on Fly.io (8081) as well as standalone (8080 in docker-compose).
	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	log.Printf("Napier Go backend listening on :%s", port)
	httpServer := &http.Server{
		Addr:    ":" + port,
		Handler: api.NewRouter(orchestrator, pool, rdb, rustClient),
	}
	go func() {
		if err := httpServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("Go backend HTTP server failed: %v", err)
		}
	}()

	// Graceful shutdown
	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
	<-quit
	log.Println("Shutting down...")

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	if err := httpServer.Shutdown(ctx); err != nil {
		log.Fatalf("HTTP shutdown failed: %v", err)
	}
	log.Println("Server exited")
}
