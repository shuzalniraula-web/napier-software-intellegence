# Napier native issue-engine server — Fly.io production image.
# Build context is the REPOSITORY ROOT (this file lives at the root so
# Fly's GitHub/dashboard launch finds it without a working-directory
# override). The web app itself stays on Cloudflare Workers (Nitro
# cloudflare target, deployed via wrangler); this image is the Rust
# server from napier-worker/.
# Pinned to bookworm to match the runtime (debian:bookworm-slim, glibc 2.36):
# unpinned rust:1-slim (trixie) produced GLIBC_2.39 weak-version warnings.
FROM rust:1-slim-bookworm AS build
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
# git: sandbox clone/worktree. Node 22 (NodeSource): JS/TS gate commands in
# cloned repos + agent CLIs (Gemini CLI needs >=20, Qwen Code >=22).
# Agent CLIs: Claude Code / Codex / OpenCode / Gemini CLI / Qwen Code /
# Cursor Agent for the Buildspace runner (headless, disposable clones). Keys are
# per-user (forwarded per run by the main worker) with operator Fly secrets
# as fallback. The Cursor install is best-effort: if its installer ever
# changes, the image still builds and Cursor runs fail closed (503 naming
# the missing binary) instead of breaking every other agent.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl git \
 && curl -fsSL https://deb.nodesource.com/setup_22.x | bash - \
 && apt-get install -y --no-install-recommends nodejs \
 && npm install -g @anthropic-ai/claude-code @openai/codex opencode-ai @google/gemini-cli @qwen-code/qwen-code \
 && rm -rf /var/lib/apt/lists/*
RUN curl -fsSL https://cursor.com/install | bash \
 || echo "WARNING: Cursor Agent CLI install failed; cursor runs will fail closed" \
 ; ln -sf "$HOME/.local/bin/cursor-agent" /usr/local/bin/cursor-agent || true \
 ; cursor-agent --version || echo "WARNING: cursor-agent not available in this image"
COPY --from=build /usr/local/bin/napier-issues-serve /usr/local/bin/napier-issues-serve
COPY --from=go-build /usr/local/bin/napier-go-backend /usr/local/bin/napier-go-backend
# Silent Claude Code hooks for the native workspace bridge (.cjs: always
# CommonJS regardless of any surrounding package.json "type").
COPY napier-worker/server/claude-hooks /usr/local/lib/napier-claude-hooks
# Silent Cursor hooks for the native Cursor workspace bridge (same reason).
COPY napier-worker/server/cursor-hooks /usr/local/lib/napier-cursor-hooks
ENV CLAUDE_WORKSPACES_DIR=/tmp/napier-claude-workspaces
ENV PORT=8080
ENV GO_BACKEND_BIN=/usr/local/bin/napier-go-backend
ENV GO_BACKEND_PORT=8081
ENV GO_BACKEND_URL=http://127.0.0.1:8081
ENV RUST_DEPTH_URL=http://127.0.0.1:8080/depth
EXPOSE 8080
CMD ["/usr/local/bin/napier-issues-serve"]
