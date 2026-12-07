import { createFileRoute } from "@tanstack/react-router";
import { detectPatterns, isMechanical } from "@/lib/detection/rules";
import { applyMechanicalFix } from "@/lib/detection/mechanical-fixes";
import { callerKey, rateLimited } from "@/lib/public-api-limit";

/**
 * Real bug detection over real source.
 *
 *   POST /api/self/scan { path, source }
 *
 * This replaces a static catalogue of pattern names with rules that read the
 * file. Each finding carries a file, a line range, the offending lines, and the
 * evidence that produced it, so a reviewer can check the claim rather than
 * trust it.
 *
 * Findings in the mechanical subset also get a deterministic fix, computed with
 * no model call at all — which is the whole point of the split: detection is the
 * 95% that must never depend on a rented API, and the fixes it can produce
 * deterministically need no key either.
 */

/** Largest source the rules will read in one request. */
const MAX_SOURCE = 200_000;

export const Route = createFileRoute("/api/self/scan")({
  // $ts-ignore - route path validated at build time
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return Response.json({ error: "Too many requests. Try again shortly." }, { status: 429 });

        try {
          const body = (await request.json()) as Record<string, unknown>;
          const path = typeof body["path"] === "string" ? body["path"].trim() : "";
          const source = typeof body["source"] === "string" ? body["source"] : "";
          const wantFixes = body["fix"] !== false;

          if (!path) return Response.json({ error: "path is required." }, { status: 400 });
          if (!source.trim())
            return Response.json({ error: "source is required: send the file to inspect." }, { status: 400 });
          if (source.length > MAX_SOURCE)
            return Response.json(
              { error: `source exceeds the ${MAX_SOURCE / 1000} KB scan limit.` },
              { status: 400 },
            );

          const findings = detectPatterns({ path, source });

          // Deterministic fixes are offered only for the mechanical subset, and
          // only when the generated edit passes the same validation a model
          // answer would. A failed deterministic fix is reported as a failure,
          // never as a fix.
          const fixed = [];
          for (const finding of findings) {
            if (!wantFixes || !isMechanical(finding.patternId)) {
              fixed.push({ ...finding, fixAvailable: false });
              continue;
            }
            const result = await applyMechanicalFix(source, finding);
            fixed.push({
              ...finding,
              fixAvailable: result.ok,
              ...(result.ok
                ? { fixedCode: result.code, changedLines: result.changedLines, fixSource: "deterministic" }
                : { fixError: result.reason }),
            });
          }

          const mechanicalFindings = findings.filter((f) => f.mechanical).length;
          return Response.json({
            success: true,
            path,
            scanned: {
              lines: source.split("\n").length,
              findings: findings.length,
              mechanical: mechanicalFindings,
              needingModel: findings.length - mechanicalFindings,
            },
            patterns: fixed,
            summary: findings.length
              ? `${findings.length} finding(s): ${mechanicalFindings} with a deterministic fix, ${findings.length - mechanicalFindings} that need a model.`
              : "No anti-patterns found in this file.",
            analysedAt: new Date().toISOString(),
            engineVersion: "v5 (deterministic detection, no model required)",
          });
        } catch (error) {
          return Response.json(
            { error: error instanceof Error ? error.message : "Scan failed" },
            { status: 500 },
          );
        }
      },
    },
  },
});