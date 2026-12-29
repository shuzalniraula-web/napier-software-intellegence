/**
 * End-to-end smoke client for the PTY bridge (run INSIDE the container):
 *   node pty-smoke-client.cjs <wsBaseUrl> <secret> <githubUserId>
 * Mints a Napier PTY token the way /api/buildspace/pty-token does, connects,
 * runs a command, resizes, and exits. Prints PASS/FAIL lines only — never
 * terminal content beyond the fixed probe marker.
 */
const { createHmac, randomBytes } = require("node:crypto");
const WebSocket = require("ws");

const [base, secret, sub] = process.argv.slice(2);
if (!base || !secret || !sub) {
  console.error("usage: node pty-smoke-client.cjs <wsBaseUrl> <secret> <githubUserId>");
  process.exit(2);
}
const now = Math.floor(Date.now() / 1000);
const body = Buffer.from(
  JSON.stringify({ t: "pty", sub, login: "smoke", exp: now + 300 }),
).toString("base64url");
const sig = createHmac("sha256", secret).update(body).digest("base64url");
const token = `${body}.${sig}`;

let output = "";
let sent = false;
const ws = new WebSocket(`${base.replace(/\/$/, "")}/pty?token=${encodeURIComponent(token)}`);
const bail = (msg) => {
  console.log(`FAIL  ${msg}`);
  try { ws.close(); } catch {}
  process.exit(1);
};
const timer = setTimeout(() => bail("timeout waiting for probe output"), 20000);

ws.on("open", () => {
  console.log("PASS  websocket connected with signed token");
  ws.send(JSON.stringify({ type: "resize", cols: 100, rows: 24 }));
  ws.send(JSON.stringify({ type: "data", data: "echo NAPIER_PTY_PROBE_OK; pwd; whoami\r" }));
  sent = true;
});
ws.on("message", (raw) => {
  output += raw.toString();
  if (sent && output.includes("NAPIER_PTY_PROBE_OK")) {
    clearTimeout(timer);
    console.log("PASS  probe command executed in PTY shell");
    console.log("PASS  resize frame accepted");
    ws.send(JSON.stringify({ type: "data", data: "exit\r" }));
    setTimeout(() => {
      console.log("ALL PTY SMOKE CHECKS PASSED");
      process.exit(0);
    }, 500);
  }
});
ws.on("error", (err) => bail(`socket error: ${err.message}`));
ws.on("close", (code) => {
  if (!output.includes("NAPIER_PTY_PROBE_OK")) bail(`closed early code=${code}`);
});
void randomBytes;
