import { createFileRoute } from "@tanstack/react-router";
import { json } from "@/lib/integrations/github";
import { callerKey, rateLimited } from "@/lib/public-api-limit";
import {
  classifyUpstreamFailure,
  normalizeSandboxUrl,
  sandboxConfig,
  sandboxHost,
  sandboxNotConfiguredPayload,
} from "@/lib/sandbox";

/**
 * Sandbox health diagnostic. Safe to call from the Buildspace UI.
 * Never returns the sandbox key. Reports config, reachability, and the
 * real upstream status/error code when the host is dead (e.g. 530/1016).
 */
export const Route = createFileRoute("/api/sandbox/health")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (rateLimited(`sandbox-health:${callerKey(request)}`))
          return json({ ok: false, error: "Too many requests. Try again shortly." }, { status: 429 });

        const probeUrl = new URL(request.url).searchParams.get("url") ?? "";
        const config = sandboxConfig();
        const probe = probeUrl ? (normalizeSandboxUrl(probeUrl) || "") : "";
        // Probe mode: check a user-provided bridge URL for reachability WITHOUT
        // sending the server sandbox key. Used by the Buildspace "Bridge URL" field.
        if (probe) {
          const targetHost = sandboxHost(probe);
          const started = Date.now();
          try {
            const res = await fetch(`${probe}/health`, { method: "GET", signal: AbortSignal.timeout(10_000) });
            const text = await res.text();
            const latencyMs = Date.now() - started;
            let body: unknown = null; let isJson = false;
            try { body = JSON.parse(text); isJson = true; } catch { body = null; }
            if (isJson) return json({ ok: res.ok, stage: res.ok ? "ready" : "upstream_error", status: res.status, latencyMs, targetHost, sandbox: body, probe: true });
            const classified = classifyUpstreamFailure(res.status, text);
            return json({ ok: false, stage: classified.stage, status: res.status, latencyMs, ...(classified.errorCode ? { errorCode: classified.errorCode } : {}), targetHost, error: classified.message, probe: true }, { status: res.status >= 400 ? res.status : 502 });
          } catch (error) {
            const message = error instanceof Error ? error.message : "Probe failed.";
            return json({ ok: false, stage: "network", status: 502, latencyMs: Date.now() - started, targetHost: sandboxHost(probe), error: message, probe: true }, { status: 502 });
          }
        }
        if (!config) {
          return json(sandboxNotConfiguredPayload("sandbox.health"), { status: 503 });
        }

        const targetHost = sandboxHost(config.url);
        const started = Date.now();
        try {
          const res = await fetch(`${config.url}/health`, {
            method: "GET",
            headers: { "x-napier-sandbox-key": config.key },
            signal: AbortSignal.timeout(10_000),
          });
          const text = await res.text();
          const latencyMs = Date.now() - started;
          let body: unknown = null;
          let isJson = false;
          try { body = JSON.parse(text); isJson = true; } catch { body = null; }

          if (res.ok && isJson) {
            const data = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
            return json({
              ok: true,
              stage: "ready",
              status: res.status,
              latencyMs,
              targetHost,
              sandbox: data,
            });
          }

          if (!isJson) {
            const classified = classifyUpstreamFailure(res.status, text);
            return json({
              ok: false,
              stage: classified.stage,
              status: res.status,
              latencyMs,
              ...(classified.errorCode ? { errorCode: classified.errorCode } : {}),
              targetHost,
              error: classified.message,
            }, { status: res.status >= 400 ? res.status : 502 });
          }

          const data = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
          const msg = typeof data["error"] === "string" ? data["error"] : `Sandbox health returned HTTP ${res.status}.`;
          const stage = res.status === 401 || res.status === 403 ? "auth" : "upstream_error";
          return json({ ok: false, stage, status: res.status, latencyMs, targetHost, error: msg, sandbox: data }, { status: res.status });
        } catch (error) {
          const latencyMs = Date.now() - started;
          const message = error instanceof Error ? error.message : "Sandbox health check failed.";
          const stage = /fetch failed|network|ECONN|ENOTFOUND|ETIMEDOUT|dns/i.test(message) ? "network" : "unknown";
          return json({
            ok: false,
            stage,
            status: 502,
            latencyMs,
            targetHost,
            error: stage === "network"
              ? "The agent host isn't responding. It may be stopped, redeploying, or NAPIER_SANDBOX_URL is wrong."
              : message,
          }, { status: 502 });
        }
      },
    },
  },
});
