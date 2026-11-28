// Durable Nykst learning worker. No external Go dependencies.
// Reads pending jobs from Supabase and calls the internal retune endpoint
// with bounded retries. The TypeScript webhook keeps working without it.
package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"time"
)

type job struct {
	ID         string `json:"id"`
	Repository string `json:"repository"`
	Attempts   int    `json:"attempts"`
}

var (
	supabaseURL string
	serviceKey  string
	nykstURL    string
	secret      string
	client      *http.Client
)

func env(name string) string { return os.Getenv(name) }

func supabase(path string) string {
	return supabaseURL + "/rest/v1/" + path
}

func getJobs() ([]job, error) {
	req, _ := http.NewRequest("GET", supabase("nykst_worker_jobs?status=eq.pending&order=created_at.asc&limit=10"), nil)
	req.Header.Set("apikey", serviceKey)
	req.Header.Set("Authorization", "Bearer "+serviceKey)
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("supabase jobs: %s", resp.Status)
	}
	var jobs []job
	if err := json.NewDecoder(resp.Body).Decode(&jobs); err != nil {
		return nil, err
	}
	return jobs, nil
}

func setStatus(id string, status string, errText string, attempts int) error {
	payload := map[string]any{"status": status, "attempts": attempts, "updated_at": time.Now().UTC().Format(time.RFC3339)}
	if errText != "" {
		payload["last_error"] = errText
	}
	body, _ := json.Marshal(payload)
	req, _ := http.NewRequest("PATCH", supabase("nykst_worker_jobs?id=eq."+id), bytes.NewReader(body))
	req.Header.Set("apikey", serviceKey)
	req.Header.Set("Authorization", "Bearer "+serviceKey)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Prefer", "return=minimal")
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		return fmt.Errorf("supabase update: %s", resp.Status)
	}
	return nil
}

func retune(repository string) error {
	body, _ := json.Marshal(map[string]string{"repository": repository})
	var last error
	for attempt := 1; attempt <= 3; attempt++ {
		req, _ := http.NewRequest("POST", nykstURL+"/api/internal/retune", bytes.NewReader(body))
		req.Header.Set("content-type", "application/json")
		req.Header.Set("x-nykst-internal", secret)
		resp, err := client.Do(req)
		if err == nil {
			_, _ = io.Copy(io.Discard, resp.Body)
			resp.Body.Close()
			if resp.StatusCode >= 200 && resp.StatusCode < 300 {
				return nil
			}
			last = fmt.Errorf("retune: %s", resp.Status)
		} else {
			last = err
		}
		time.Sleep(time.Duration(attempt) * time.Second)
	}
	return last
}

func cycle() {
	jobs, err := getJobs()
	if err != nil {
		log.Printf("get jobs: %v", err)
		return
	}
	for _, j := range jobs {
		attempts := j.Attempts + 1
		if err := setStatus(j.ID, "running", "", attempts); err != nil {
			log.Printf("claim %s: %v", j.ID, err)
			continue
		}
		if err := retune(j.Repository); err != nil {
			log.Printf("retune %s: %v", j.Repository, err)
			_ = setStatus(j.ID, "failed", err.Error(), attempts)
			continue
		}
		if err := setStatus(j.ID, "done", "", attempts); err != nil {
			log.Printf("finish %s: %v", j.ID, err)
		}
	}
}

func main() {
	supabaseURL = env("SUPABASE_URL")
	serviceKey = env("SUPABASE_SERVICE_ROLE_KEY")
	nykstURL = env("NYKST_URL")
	secret = env("NYKST_INTERNAL_SECRET")
	if supabaseURL == "" || serviceKey == "" || nykstURL == "" || secret == "" {
		log.Fatal("SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, NYKST_URL and NYKST_INTERNAL_SECRET are required")
	}
	client = &http.Client{Timeout: 20 * time.Second}
	interval := 5 * time.Second
	if raw := env("WORKER_POLL_SECONDS"); raw != "" {
		if parsed, err := time.ParseDuration(raw + "s"); err == nil {
			interval = parsed
		}
	}
	log.Printf("Nykst worker started (poll %s)", interval)
	for {
		cycle()
		time.Sleep(interval)
	}
}
