package mcp

import (
	"context"
	"fmt"
	"log"

	"nykst-go-backend/internal/job"
	"nykst-go-backend/internal/rustclient"
)

type Service struct {
	rustClient   *rustclient.Client
	orchestrator *job.Orchestrator
}

func NewService(rustClient *rustclient.Client, orchestrator *job.Orchestrator) *Service {
	return &Service{rustClient: rustClient, orchestrator: orchestrator}
}

func (s *Service) Analyze(ctx context.Context, req *AnalyzeRequest) (*AnalyzeResponse, error) {
	log.Printf("MCP Analyze called for %d files", len(req.Files))
	result, err := s.rustClient.Analyze(ctx, req.Files)
	if err != nil {
		return nil, fmt.Errorf("rust engine analysis failed: %w", err)
	}
	return &AnalyzeResponse{
		Status:    result["status"].(string),
		FileCount: int32(result["count"].(int)),
	}, nil
}
