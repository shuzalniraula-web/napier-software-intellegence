/**
 * Napier Build Space PTY bridge.
 *
 * One WebSocket (RFC 6455) ↔ one `node-pty` shell inside THIS container.
 * The browser proves only that it belongs to a signed-in Napier user
 * (short-lived HMAC token issued by /api/buildspace/pty-token). Anthropic
 * and OpenAI credentials are entered by the user directly in the terminal
 * and exist only inside this container's per-user home — this process
 * never logs, persists, or forwards them anywhere.
 *
 * Protocol (JSON text frames from the client):
 *   { "type": "data",   "data": "<keystrokes>" }
 *   { "type": "resize", "cols": 120, "rows": 30 }
 * Server → client: raw terminal output strings.
 *
 * Logging rule: lifecycle events only (connect/disconnect/idle with the
 * Napier user id). Terminal input/output is NEVER written to stdout, disk,
 * or any store — login codes and tokens typed in the terminal cannot be
 * recorded here even by accident.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { WebSocketServer } from "ws";
import * as pty from "node-pty";

const PORT = Number(process.env["PORT"] ?? 8080);
const HOST = process.env["HOST"] ?? "0.0.0.0";
const SECRET = process.env["PTY_SHARED_SECRET"] ?? "";
const BASE_HOME = process.env["BASE_HOME"] ?? "/home/napier/users";
const TEMPLATES = process.env["TEMPLATES_DIR"] ?? "/opt/napier-templates";
const IDLE_MS = Number(process.env["PTY_IDLE_TIMEOUT_MS"] ?? 30 * 60 * 1000);
const MAX_PER_USER = Number(process.env["PTY_MAX_PER_USER"] ?? 3);
const SHELL = process.env["SHELL"] ?? "/bin/bash";
const NAPIER_MCP_URL =
  process.env["NAPIER_MCP_URL"] ?? "https://napier-software-intelligence.shuzalniraula.workers.dev/api/mcp";

if (!SECRET) {
  console.error(JSON.stringify({ event: "pty.config_error", error: "PTY_SHARED_SECRET is not set; refusing to accept connections." }));
  process.exit(1);
}

function verifyToken(token) {
  if (!token || typeof token !== "string") return null;
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const received = token.slice(dot + 1);
  if (!/^[A-Za-z0-9_-]+$/.test(body) || !/^[A-Za-z0-9_-]+$/.test(received)) return null;
  const expected = createHmac("sha256", SECRET).update(body).digest("base64url");
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  let payload;
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (payload.t !== "pty" || typeof payload.exp !== "number" || payload.exp * 1000 <= Date.now())
    return null;
  if (typeof payload.sub !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(payload.sub)) return null;
  return payload;
}

/** Per-user home: /home/napier/users/<github-id>. Persistent via volume. */
function homeFor(userId) {
  const safe = userId.replace(/[^A-Za-z0-9_-]/g, "");
  return path.join(BASE_HOME, safe);
}

/** First-run skeleton: private ~/.claude + ~/.codex dirs, workspace with the
    Napier skill + AGENTS.md + MCP template. Existing files are never
    overwritten, so logins and edits persist across restarts. */
function ensureSkeleton(home) {
  const dirs = [
    home,
    path.join(home, ".claude", "skills", "napier"),
    path.join(home, ".codex"),
    path.join(home, "workspace"),
  ];
  for (const dir of dirs) mkdirSync(dir, { recursive: true });

  const skillSrc = path.join(TEMPLATES, ".claude", "skills", "napier", "SKILL.md");
  const skillDst = path.join(home, ".claude", "skills", "napier", "SKILL.md");
  if (existsSync(skillSrc) && !existsSync(skillDst)) copyFileSync(skillSrc, skillDst);

  const agentsSrc = path.join(TEMPLATES, "AGENTS.md");
  const agentsDst = path.join(home, "workspace", "AGENTS.md");
  if (existsSync(agentsSrc) && !existsSync(agentsDst)) copyFileSync(agentsSrc, agentsDst);

  const mcpDst = path.join(home, "workspace", ".mcp.json");
  const mcpSrc = path.join(TEMPLATES, "mcp.template.json");
  if (existsSync(mcpSrc) && !existsSync(mcpDst)) {
    const rendered = readFileSync(mcpSrc, "utf8").replace("__NAPIER_MCP_URL__", NAPIER_MCP_URL);
    writeFileSync(mcpDst, rendered);
  }
}

const activeByUser = new Map();

const server = http.createServer((req, res) => {
  if (req.url === "/health" || req.url === "/") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, service: "napier-buildspace-pty" }));
    return;
  }
  res.writeHead(404, { "content-type": "application/json" });
  res.end(JSON.stringify({ error: "not_found" }));
});

const wss = new WebSocketServer({ noServer: true });
server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url ?? "", "http://localhost");
  if (url.pathname !== "/pty") {
    socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
    socket.destroy();
    return;
  }
  const payload = verifyToken(url.searchParams.get("token") ?? "");
  if (!payload) {
    socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
    socket.destroy();
    return;
  }
  const current = activeByUser.get(payload.sub) ?? 0;
  if (current >= MAX_PER_USER) {
    socket.write("HTTP/1.1 429 Too Many Sessions\r\n\r\n");
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req, payload));
});

wss.on("connection", (ws, _req, payload) => {
  const userId = payload.sub;
  activeByUser.set(userId, (activeByUser.get(userId) ?? 0) + 1);
  console.log(JSON.stringify({ event: "pty.connect", user: userId }));

  const home = homeFor(userId);
  ensureSkeleton(home);
  const workspace = path.join(home, "workspace");
  const proc = pty.spawn(SHELL, ["-i"], {
    name: "xterm-256color",
    cols: 120,
    rows: 30,
    cwd: workspace,
    env: {
      ...process.env,
      HOME: home,
      TERM: "xterm-256color",
      PS1: "napier:\\w$ ",
      NAPIER_MCP_URL,
    },
  });

  let idleTimer = null;
  const armIdle = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      try {
        proc.kill();
      } catch {}
      ws.close(4001, "idle timeout");
    }, IDLE_MS);
  };
  armIdle();

  proc.onData((data) => {
    armIdle();
    if (ws.readyState === ws.OPEN) ws.send(data);
  });
  proc.onExit(() => {
    if (ws.readyState === ws.OPEN) ws.close(4000, "shell exited");
  });

  ws.on("message", (raw) => {
    armIdle();
    let message;
    try {
      message = JSON.parse(raw.toString());
    } catch {
      return; // unknown frames are dropped, never logged
    }
    if (message.type === "data" && typeof message.data === "string") {
      proc.write(message.data);
    } else if (message.type === "resize") {
      const cols = Math.floor(Number(message.cols));
      const rows = Math.floor(Number(message.rows));
      if (cols > 0 && rows > 0 && cols <= 1000 && rows <= 1000) proc.resize(cols, rows);
    }
  });

  const cleanup = () => {
    if (idleTimer) clearTimeout(idleTimer);
    activeByUser.set(userId, Math.max(0, (activeByUser.get(userId) ?? 1) - 1));
    try {
      proc.kill();
    } catch {}
    console.log(JSON.stringify({ event: "pty.disconnect", user: userId }));
  };
  ws.on("close", cleanup);
  ws.on("error", cleanup);
});

server.listen(PORT, HOST, () => {
  console.log(JSON.stringify({ event: "pty.listen", port: PORT }));
});
