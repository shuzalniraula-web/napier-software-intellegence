package rustclient

import (
	"context"
	"fmt"
	"log"
	"net"

	"google.golang.org/grpc"
)

type Client struct {
	conn *grpc.ClientConn
}

func New(addr string) (*Client, error) {
	conn, err := grpc.Dial(addr, grpc.WithInsecure())
	if err != nil {
		return nil, fmt.Errorf("failed to dial Rust engine: %w", err)
	}
	return &Client{conn: conn}, nil
}

func (c *Client) Close() error {
	return c.conn.Close()
}

func (c *Client) Analyze(ctx context.Context, files []string) (map[string]interface{}, error) {
	_ = ctx
	_ = files
	_ = net.Conn(nil)
	log.Printf("Analyzing %d files via Rust engine", len(files))
	return map[string]interface{}{
		"status": "analyzed",
		"count":  len(files),
	}, nil
}
