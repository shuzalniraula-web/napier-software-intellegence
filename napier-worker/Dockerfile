# Napier native issue-engine server (Fly.io).
# Build context is this directory (napier-worker/), NOT server/ — the
# binary depends on the whole workspace by path.
FROM rust:1-slim AS build
RUN apt-get update \
 && apt-get install -y --no-install-recommends pkg-config libssl-dev git \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY crates ./crates
COPY worker ./worker
COPY server ./server
RUN cargo build --release --locked -p napier-issues-serve \
 && cp target/release/napier-issues-serve /usr/local/bin/napier-issues-serve

FROM debian:bookworm-slim
# git: sandbox clone/worktree. nodejs+npm: JS/TS gate commands in cloned
# repos. (Go/Cargo toolchains are NOT in this image: gate commands that
# need them record a failed gate with the spawn error as evidence.)
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates git nodejs npm \
 && npm install -g @anthropic-ai/claude-code @openai/codex opencode-ai \
 && rm -rf /var/lib/apt/lists/*
COPY --from=build /usr/local/bin/napier-issues-serve /usr/local/bin/napier-issues-serve
ENV PORT=8080
EXPOSE 8080
CMD ["/usr/local/bin/napier-issues-serve"]
