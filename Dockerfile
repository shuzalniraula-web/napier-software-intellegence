# Napier native issue-engine server — Fly.io production image.
# Build context is the REPOSITORY ROOT (this file lives at the root so
# Fly's GitHub/dashboard launch finds it without a working-directory
# override). The web app itself stays on Cloudflare Workers (Nitro
# cloudflare target, deployed via wrangler); this image is the Rust
# server from napier-worker/.
FROM rust:1-slim AS build
RUN apt-get update \
 && apt-get install -y --no-install-recommends pkg-config libssl-dev git \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY napier-worker ./napier-worker
RUN cargo build --release --locked --manifest-path napier-worker/Cargo.toml -p napier-issues-serve \
 && cp napier-worker/target/release/napier-issues-serve /usr/local/bin/napier-issues-serve

# Go orchestrator — real service, compiled from go-backend/ and launched as a
# loopback sidecar by the Rust server. It routes issue depth to the Rust
# engine (Go owns orchestration, Rust owns every verdict).
FROM golang:1.21-bookworm AS go-build
WORKDIR /src
COPY go-backend ./go-backend
RUN cd go-backend && CGO_ENABLED=0 go build -o /usr/local/bin/napier-go-backend .

FROM debian:bookworm-slim
# git: sandbox clone/worktree. nodejs+npm: JS/TS gate commands in cloned
# repos. Agent CLIs: Claude Code / Codex / OpenCode for the Buildspace
# runner (invoked headless against disposable clones; keys via Fly secrets).
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates git nodejs npm \
 && npm install -g @anthropic-ai/claude-code @openai/codex opencode-ai \
 && rm -rf /var/lib/apt/lists/*
COPY --from=build /usr/local/bin/napier-issues-serve /usr/local/bin/napier-issues-serve
COPY --from=go-build /usr/local/bin/napier-go-backend /usr/local/bin/napier-go-backend
ENV PORT=8080
ENV GO_BACKEND_BIN=/usr/local/bin/napier-go-backend
ENV GO_BACKEND_PORT=8081
ENV GO_BACKEND_URL=http://127.0.0.1:8081
ENV RUST_DEPTH_URL=http://127.0.0.1:8080/depth
EXPOSE 8080
CMD ["/usr/local/bin/napier-issues-serve"]
