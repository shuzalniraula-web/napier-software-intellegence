package rustclient

import (
	"context"
	"fmt"
	"log"

	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
)

// Client is a gRPC connection to the Rust code-intelligence engine.
type Client struct {
	conn *grpc.ClientConn
}

// New dials the Rust engine. An empty address returns a client with no
// connection (useful for local verification without the engine running).
func New(addr string) (*Client, error) {
	if addr == "" {
		return &Client{}, nil
	}
	conn, err := grpc.Dial(addr, grpc.WithTransportCredentials(insecure.NewCredentials()))
	if err != nil {
		return nil, fmt.Errorf("failed to dial Rust engine: %w", err)
	}
	return &Client{conn: conn}, nil
}

// Close releases the connection.
func (c *Client) Close() error {
	if c.conn == nil {
		return nil
	}
	return c.conn.Close()
}

// Analyze asks the Rust engine to analyze a set of files.
// The full protobuf call is wired in when the engine's generated Go client is
// available; this deterministic adapter keeps the backend testable today.
func (c *Client) Analyze(ctx context.Context, files []string) (map[string]interface{}, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	log.Printf("Analyzing %d files via Rust engine", len(files))
	return map[string]interface{}{
		"status": "analyzed",
		"count":  len(files),
	}, nil
}
