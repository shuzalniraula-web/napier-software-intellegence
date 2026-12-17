# Run Napier’s backend on your own machine — free, no card

The website stays on Cloudflare Workers (already deployed, free). This runs
only the **backend machine** — Rust issue engine + Go orchestrator + agent
CLIs (Claude Code, Codex, Cursor, Gemini, Qwen, OpenCode) + silent hooks —
from your PC, exposed through a Cloudflare Tunnel. Same Docker image as
production (`../Dockerfile`), so what runs here is what Fly ran.

**Why bother:** $0 forever, no sleep, no machine limits — and Claude/Cursor
logins persist on your disk in a Docker volume instead of dying on the next
redeploy. The trade-off is physical: your PC and internet must stay on while
users run agents.

**Fastest path (Windows, one command):**

```powershell
cd local-backend
.\start.ps1 -Native
```

Native mode needs no Docker at all: it checks/installs cargo + git + node
(winget), installs the agent CLIs via npm (Claude Code, Codex, OpenCode,
Gemini, Qwen), builds the Rust server with cargo, and runs it directly.
It then generates `SANDBOX_SHARED_SECRET` into `.env` if needed, opens a
Cloudflare quick tunnel, sets `NAPIER_SANDBOX_URL`/`NAPIER_SANDBOX_KEY` on
the production worker, and verifies `/health` through the tunnel.
Add `-InstallAutostart` once and a logon task re-runs the whole thing
after every reboot/login (quick-tunnel URL rotation included — secrets
refresh automatically). Stop with `.\start.ps1 -Stop`.

Without `-Native`, the script uses Docker mode (steps below): the same
production image Fly ran, including the official `cursor-agent` binary
(Cursor sessions are Docker-only — there is no official Windows npm
package for it). The numbered steps are the manual equivalent (use them
for a named tunnel with a stable hostname).

## 1. Install prerequisites (once)

- **Docker Desktop** — <https://www.docker.com/products/docker-desktop/>
  (Windows: `winget install Docker.DockerDesktop`)
- **cloudflared** — <https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/>
  (Windows: `winget install Cloudflare.cloudflared`)

## 2. Configure secrets

```powershell
cd local-backend
Copy-Item .env.example .env
```

Generate the shared secret (see `.env.example` for the one-liner) and paste
it as `SANDBOX_SHARED_SECRET`. Optionally add `GITHUB_TOKEN` (read-only PAT)
for private-repo clones in native workspaces. **Never commit `.env`.**

## 3. Start the backend

```powershell
docker compose up -d --build
docker compose logs -f napier-backend   # wait for "listening on 0.0.0.0:8080"
curl http://127.0.0.1:8080/health       # {"ok":true,...} means up
```

First build takes a while (Rust + Go + agent CLIs). Later starts are seconds.
The backend port binds to `127.0.0.1` only — the tunnel is the public door;
your LAN cannot reach it directly.

## 4. Expose it through Cloudflare Tunnel

**Quick tunnel (testing, URL changes on every restart):**

```powershell
cloudflared tunnel --url http://localhost:8080
```

Copy the `https://….trycloudflare.com` address it prints.

**Named tunnel (stable address, recommended):** needs a domain on a free
Cloudflare account (a free DDNS subdomain CNAME’d into Cloudflare, or any
domain you own):

```powershell
cloudflared tunnel login
cloudflared tunnel create napier-backend
cloudflared tunnel route dns napier-backend backend.example.com
```

Copy `cloudflared-config.example.yml` to `~/.cloudflared/config.yml`, fill in
the tunnel UUID, credentials path, and your hostname, then run:

```powershell
cloudflared tunnel run napier-backend
```

## 5. Point the website at your machine

(`.\start.ps1` already did this step automatically — the manual version:)

From the repo root, set the main worker’s sandbox URL to your tunnel address
(keep the **same** `NAPIER_SANDBOX_KEY` value as `SANDBOX_SHARED_SECRET` —
if you generated a new secret in step 2, update both):

```powershell
npx wrangler secret put NAPIER_SANDBOX_URL
# paste: https://<your-tunnel-hostname>
npx wrangler secret put NAPIER_SANDBOX_KEY
# paste: <the same value as SANDBOX_SHARED_SECRET in local-backend/.env>
npx wrangler deploy
```

Verify end-to-end: open the website → Buildspace → pick a repo → **Run free**
(OpenCode). The run executes on your machine; logs appear in
`docker compose logs -f`.

## 6. Day-to-day

| Task | Command (in `local-backend/`) |
|---|---|
| Start | `docker compose up -d` (+ tunnel command from step 4) |
| Stop | `docker compose down` |
| Logs | `docker compose logs -f napier-backend` |
| Rebuild after code changes | `git pull` in repo root, then `docker compose up -d --build` |
| Wipe workspaces/logins | `docker compose down -v` (destroys the volume — logins included) |

Tip: start Docker Desktop and the tunnel automatically with Windows
(“start on sign-in” in Docker Desktop settings; add `cloudflared tunnel run
napier-backend` to a startup shortcut) and the backend is simply always there
while the PC is on.

## Security notes

- `.env` holds the sandbox secret — it is gitignored; treat it like a password.
- The backend fails closed: without `SANDBOX_SHARED_SECRET` it refuses agent
  and gates execution entirely.
- Browsers never see the secret: the main worker proxies with it server-side,
  and native-workspace WebSockets use short-lived HMAC tickets.
- Users’ native Claude/Cursor logins live in the `napier-workspaces` volume on
  your disk. Anyone with admin access to this PC can read them — same trust
  boundary as any self-hosted runner. Don’t share the PC account.
