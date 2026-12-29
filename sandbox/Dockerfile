# Napier Build Space — hardened sandbox image.
#
# Build from the REPO ROOT (context needs cli/ and .claude/):
#   docker build -f sandbox/Dockerfile -t napier-buildspace .
#
# Contains ONLY the official, unmodified CLIs. No Napier code collects,
# proxies, or stores Anthropic/OpenAI credentials: users authenticate
# inside the terminal with each CLI's native flow, and their login state
# persists in the per-user home volume (/home/napier/users/<id>, mounted
# by the deployment — see sandbox/README.md).

FROM node:22-bookworm-slim

# System tools + native-build toolchain for node-pty (compiled HERE, in the
# Linux build — never copy host binaries into the image).
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    bash ca-certificates curl git jq python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

# Official, unmodified agent CLIs.
RUN npm install -g @anthropic-ai/claude-code @openai/codex

# Non-root user. Per-user homes live under /home/napier/users and are the
# persistent volume mount point in deployment.
RUN useradd --create-home --uid 10001 --shell /bin/bash napier \
  && mkdir -p /home/napier/users \
  && chown -R napier:napier /home/napier

# PTY bridge (deps installed in-image so node-pty builds for Linux).
WORKDIR /opt/pty
COPY sandbox/package.json ./
RUN npm install --omit=dev && npm cache clean --force
COPY sandbox/pty-server.mjs ./

# Napier CLI on PATH.
COPY cli/napier.mjs /usr/local/bin/napier
RUN chmod +x /usr/local/bin/napier

# Guided Codex starter: device-code flow with an inline explanation (and
# API-key fallback) when the account setting blocks device sign-in.
COPY sandbox/start-codex.sh /usr/local/bin/start-codex
RUN chmod +x /usr/local/bin/start-codex

# Pre-seeded templates the bridge copies into each new user's home:
# the Napier Agent Skill (auto-discovered by Claude Code), Codex's
# AGENTS.md, and the MCP config (Napier token via env reference only).
COPY .claude/skills/napier/SKILL.md /opt/napier-templates/.claude/skills/napier/SKILL.md
COPY sandbox/templates/AGENTS.md /opt/napier-templates/AGENTS.md
COPY sandbox/templates/mcp.template.json /opt/napier-templates/mcp.template.json

USER napier
VOLUME ["/home/napier/users"]
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD curl -fsS http://127.0.0.1:8080/health || exit 1

CMD ["node", "/opt/pty/pty-server.mjs"]
