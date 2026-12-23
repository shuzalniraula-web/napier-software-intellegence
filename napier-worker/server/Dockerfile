# Napier sandbox host: the native issue server with agent bridges.
# Build context is the workspace root (napier-worker/):
#   docker build -f server/Dockerfile -t napier-sandbox .
FROM rust:1-bookworm AS build
WORKDIR /app
COPY . .
RUN cargo build --release -p napier-issues-serve

FROM debian:bookworm-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    git ca-certificates curl nodejs npm openssh-client \
  && rm -rf /var/lib/apt/lists/*
# The agent CLIs the bridges spawn. Logins persist when /root is a volume.
RUN npm install -g @anthropic-ai/claude-code @openai/codex opencode-ai
# Cursor's CLI installs beside its own index.js; /root is shadowed by a
# volume at runtime, so install into /opt/cursor and keep that on PATH.
# It also probes /usr/local/bin/node first, so link the Debian node there.
RUN ln -sf /usr/bin/node /usr/local/bin/node \
  && HOME=/opt/cursor sh -c 'curl -fsSL https://cursor.com/install | bash'
ENV PATH="/opt/cursor/.local/bin:${PATH}"
COPY --from=build /app/target/release/napier-issues-serve /usr/local/bin/napier-issues-serve
ENV PORT=8080
EXPOSE 8080
CMD ["napier-issues-serve"]
