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

FROM debian:bookworm-slim
# git: sandbox clone/worktree. nodejs+npm: JS/TS gate commands in cloned
# repos. Agent CLIs: Claude Code / Codex / OpenCode for the Buildspace
# runner (invoked headless against disposable clones; keys via Fly secrets).
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates git nodejs npm \
 && npm install -g @anthropic-ai/claude-code @openai/codex opencode-ai \
 && rm -rf /var/lib/apt/lists/*
COPY --from=build /usr/local/bin/napier-issues-serve /usr/local/bin/napier-issues-serve
ENV PORT=8080
EXPOSE 8080
CMD ["/usr/local/bin/napier-issues-serve"]
