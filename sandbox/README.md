# Napier Build Space — sandbox container & PTY bridge

A zero-download terminal inside Napier: users open **Build Space** in the
graph workspace, get a real `xterm.js` terminal attached to their own
isolated container shell, and run the **official, unmodified** `claude`
(`@anthropic-ai/claude-code`) and `codex` (`@openai/codex`) CLIs with their
own Claude/ChatGPT plans.

## Compliance model (by construction)

- Only the official CLIs are installed (`npm i -g @anthropic-ai/claude-code
  @openai/codex` in `Dockerfile`). No login modal, no OAuth proxy, no
  credential collection of any kind.
- Users authenticate **inside the terminal**: `claude` runs its native
  flow; Codex via `codex login --device-auth` (or `--with-api-key`).
- Login state lives only in the per-user home volume
  (`/home/napier/users/<github-id>/.claude`, `.codex/auth.json`) inside the
  container deployment. Napier's backend never stores Anthropic/OpenAI
  credentials.
- The PTY bridge logs lifecycle events only. Terminal input/output is
  never written to stdout, disk, or logs, so login codes typed in the
  terminal cannot be recorded.
- Napier authentication for the socket itself is separate: the Napier
  Worker (`POST /api/buildspace/pty-token`, GitHub session required)
  issues a 5-minute HMAC token; the bridge verifies it with
  `PTY_SHARED_SECRET`. Set the **same value** as `PTY_JWT_SECRET` on the
  Worker. The MCP template uses the user's own **Napier** token via the
  `NAPIER_TOKEN` env reference only.

## Run locally (Docker)

```bash
# from the repo root — context includes cli/ and .claude/
docker build -f sandbox/Dockerfile -t napier-buildspace .

docker volume create napier-homes
docker run -d --name napier-buildspace \
  -e PTY_SHARED_SECRET="choose-a-long-random-secret" \
  -v napier-homes:/home/napier/users \
  -p 8080:8080 napier-buildspace

# verify the three binaries
docker exec napier-buildspace claude --version
docker exec napier-buildspace codex --version
docker exec napier-buildspace napier --help

# end-to-end PTY probe (connect, run, resize, exit)
docker cp sandbox/pty-smoke-client.cjs napier-buildspace:/opt/pty/client.cjs
docker exec napier-buildspace node /opt/pty/client.cjs \
  http://127.0.0.1:8080 "choose-a-long-random-secret" 424242
```

Restart persistence check: run a shell in the container, create a file
under the user's home, `docker restart napier-buildspace`, confirm the
file is still there.

## Run it on your own PC (no Fly.io)

On Windows with Docker Desktop and `cloudflared` installed, one script does
the whole hosting setup — build, detached container on the persistent
`napier-homes` volume, Cloudflare quick tunnel (HTTPS/WSS), and matching
`PTY_JWT_SECRET` + `PTY_PUBLIC_URL` secrets on the Napier Worker:

```powershell
.\sandbox\run-local.ps1            # start (fresh secret + tunnel URL each run)
.\sandbox\run-local.ps1 -Stop      # stop tunnel + container (volume kept)
```

The PC must stay on with Docker Desktop running while Build Space is in
use. After a reboot just run the script again — homes, `~/.claude`, and
`~/.codex` persist in the volume, and the script republishes the new
tunnel URL to the Worker automatically. The rest of this README (local
Docker commands, env table) applies unchanged; only the host differs.

## Deploy (Fly.io, optional)

```bash
SECRET=$(openssl rand -hex 32)   # keep this value; both sides need it

flyctl apps create napier-buildspace-pty
flyctl volumes create napier_homes --app napier-buildspace-pty --region iad --size 1
flyctl secrets set PTY_SHARED_SECRET="$SECRET" --app napier-buildspace-pty
flyctl deploy -c sandbox/fly.toml --dockerfile sandbox/Dockerfile .

# Napier Worker side (same secret + the public URL):
echo "$SECRET" | npx wrangler secret put PTY_JWT_SECRET
echo "https://napier-buildspace-pty.fly.dev" | npx wrangler secret put PTY_PUBLIC_URL
```

Until `PTY_PUBLIC_URL` is set on the Worker, Build Space honestly shows
“not configured” instead of pretending to connect.

## Configuration

| Env | Where | Purpose |
| --- | --- | --- |
| `PTY_SHARED_SECRET` | bridge | Verifies Napier-issued PTY tokens |
| `PTY_JWT_SECRET` | Worker | Signs PTY tokens (`/api/buildspace/pty-token`) |
| `PTY_PUBLIC_URL` | Worker | Public bridge URL handed to the browser |
| `PTY_IDLE_TIMEOUT_MS` | bridge | Idle shell disconnect (default 30 min; home volume untouched) |
| `PTY_MAX_PER_USER` | bridge | Simultaneous terminals per user (default 3) |
| `BASE_HOME` | bridge | Per-user homes root (default `/home/napier/users`) |
| `NAPIER_MCP_URL` | bridge | MCP URL rendered into workspace `.mcp.json` |
