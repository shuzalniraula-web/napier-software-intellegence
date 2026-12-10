package main

import (
	"context"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
	"google.golang.org/grpc"

	"nykst-go-backend/internal/api"
	"nykst-go-backend/internal/job"
	"nykst-go-backend/internal/mcp"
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

	// gRPC server for MCP
	grpcListener, err := net.Listen("tcp", ":50052")
	if err != nil {
		log.Fatalf("Failed to listen on gRPC port: %v\n", err)
	}
	grpcServer := grpc.NewServer()
	mcp.RegisterMCPServiceServer(grpcServer, mcp.NewService(rustClient, orchestrator))
	go func() {
		log.Println("gRPC MCP server listening on :50052")
		if err := grpcServer.Serve(grpcListener); err != nil {
			log.Fatalf("gRPC server failed: %v", err)
		}
	}()

	// HTTP API server
	httpServer := &http.Server{
		Addr:    ":8080",
		Handler: api.NewRouter(orchestrator, pool, rdb),
	}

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
	grpcServer.Stop()
	log.Println("Server exited")
}
