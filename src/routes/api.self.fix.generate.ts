import { createFileRoute } from "@tanstack/react-router";
import { fixDiff, validateFix } from "@/lib/fix-validation";
import { detectPatterns, isMechanical } from "@/lib/detection/rules";
import { applyMechanicalFix } from "@/lib/detection/mechanical-fixes";
import {
  AiKeyError,
  chatWithUserKey,
  currentUserId,
  loadUserKey,
  platformGeminiKey,
} from "@/lib/byok.server";
import { callerKey, rateLimited } from "@/lib/public-api-limit";

/**
 * Self-fix generation: Napier names a pattern in its own source and asks a real
 * LLM for the minimal edit that removes it.
 *
 * The candidate is validated before it is returned: it must be plain code, it
 * must parse as TypeScript, and it must differ from the original. A model that
 * returns prose, a fenced block, or the original unchanged produces
 * generationSucceeded:false with the reason — never a stored "fix" that does
 * nothing.
 *
 * Degradation is explicit, not silent. With no AI key the endpoint says
 * needsKey:true and generationSucceeded:false rather than presenting a
 * placeholder as if it were a fix.
 *
 * The model is called in-process through chatWithUserKey, which is the same
 * call /api/ai/chat makes. Re-POSTing to that route duplicated its auth and
 * size limits and added a failure mode of its own — the self-request came back
 * 404 while the identical direct call returned 401.
 */

const CODE_SYSTEM = [
  "You are Napier's self-healing system working on Napier's own TypeScript source.",
  "You return code, never prose.",
  "",
  "Rules:",
  "1. Make the MINIMAL edit that removes the named anti-pattern.",
  "2. Keep every existing signature, export, and behaviour that the pattern does not touch.",
  "3. Do not add dependencies, comments explaining the fix, or TODO markers.",
  "4. Do not re-format untouched lines.",
  "",
  "Reply with ONLY the corrected code. No markdown fences, no commentary, no explanation.",
].join("\n");

type Severity = "low" | "medium" | "high";

/**
 * Enough for a real source file, small enough that the request always reaches
 * the provider. /api/ai/chat caps its own prompt at 12,000 characters; this
 * route sends the file plus its framing, so it leaves more headroom than that.
 */
const MAX_CONTEXT_CHARS = 20_000;

function noFix(
  request: Request,
  extra: Record<string, unknown>,
  reason: string,
  howToEnable: string[],
): Response {
  return Response.json(
    {
      success: false,
      generationSucceeded: false,
      error: reason,
      howToEnable,
      engineVersion: "v5 (self-healing, real LLM)",
      ...extra,
    },
    { status: 200, headers: { "cache-control": "no-store" } },
  );
}

export const Route = createFileRoute("/api/self/fix/generate")({
  // $ts-ignore - route path validated at build time
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return Response.json({ error: "Too many requests. Try again shortly." }, { status: 429 });

        // Declared outside the try so the error path can still name the pattern
        // it was asked about. Declaring them inside made the catch block throw.
        let patternId = "";
        let patternName = "";
        let severity: Severity = "medium";
        let codeContext = "";
        let filePath = "";
        let truncatedTo: string | null = null;

        try {
          const body = (await request.json()) as Record<string, unknown>;
          patternId = typeof body["patternId"] === "string" ? body["patternId"] : "";
          patternName = typeof body["patternName"] === "string" ? body["patternName"] : "";
          codeContext = typeof body["codeContext"] === "string" ? body["codeContext"] : "";
          filePath = typeof body["filePath"] === "string" ? body["filePath"] : "";
          severity =
            body["severity"] === "low" || body["severity"] === "high"
              ? (body["severity"] as Severity)
              : "medium";

          if (!patternId || !patternName)
            return Response.json(
              { error: "Missing required fields: patternId, patternName" },
              { status: 400 },
            );
          if (!codeContext.trim())
            return Response.json(
              { error: "codeContext is required: send the source the fix must change." },
              { status: 400 },
            );
          // The provider rejects oversized prompts, and a request that never
          // reaches the model reports itself as a provider failure rather than
          // as what it is. Send a bounded slice of the file instead, and say
          // which lines it covers so the fix is reviewed with that in mind.
          if (codeContext.length > MAX_CONTEXT_CHARS) {
            const lines = codeContext.split("\n");
            const kept: string[] = [];
            let size = 0;
            for (const line of lines) {
              if (size + line.length + 1 > MAX_CONTEXT_CHARS) break;
              kept.push(line);
              size += line.length + 1;
            }
            codeContext = kept.join("\n");
            truncatedTo = `${kept.length} line(s)`;
          }

          // ---- deterministic first ------------------------------------------
          // Detection is local. When the pattern has a mechanical fix, the edit
          // is already known and no model call is made at all — which is the
          // point: this path needs no AI key and cannot be blocked by an
          // outage or a billing problem.
          const localFindings = detectPatterns({ path: filePath || "src/unknown.ts", source: codeContext });
          const match = localFindings.find(
            (finding) => finding.patternId === patternId && isMechanical(finding.patternId),
          );
          if (match) {
            const mechanical = await applyMechanicalFix(codeContext, match);
            if (mechanical.ok)
              return Response.json(
                {
                  success: true,
                  generationSucceeded: true,
                  source: "deterministic",
                  patternId,
                  patternName,
                  severity,
                  ...(filePath ? { filePath } : {}),
                  fixedCode: mechanical.code,
                  diff: fixDiff(codeContext.trim(), mechanical.code),
                  changedLines: mechanical.changedLines,
                  provider: null,
                  modelCalled: false,
                  finding: {
                    line: match.line,
                    endLine: match.endLine,
                    evidence: match.evidence,
                  },
                  nextSteps: [
                    "Review the diff above. This edit was computed locally, not by a model.",
                    "Run POST /api/precommit/guard with the file you are about to change.",
                    "POST /api/self/fix/apply to commit the fix and record it in consequence memory.",
                    "POST /api/self/scan to confirm the pattern is gone from this file.",
                  ],
                  generatedAt: new Date().toISOString(),
                  engineVersion: "v5 (deterministic fix, no model)",
                },
                { status: 200, headers: { "cache-control": "no-store" } },
              );
          }

          // ---- resolve the model --------------------------------------------
          const userId = await currentUserId(request);
          const storedKey = userId ? await loadUserKey(userId) : null;
          const model = storedKey ?? platformGeminiKey();
          const provider = model?.provider ?? null;

          if (!model)
            return noFix(
              request,
              { patternId, patternName, severity, needsKey: true },
              "No AI provider key is configured. Add one in API Settings to generate real fixes.",
              [
                "Open API Settings and add a provider key (one-time setup).",
                "Re-run POST /api/self/fix/generate with the same patternId and codeContext.",
                "Then POST /api/self/fix/apply to record the verified fix in consequence memory.",
              ],
            );

          if (model.local)
            return noFix(
              request,
              { patternId, patternName, severity, needsKey: false },
              "This provider runs on your own machine and cannot be reached from the server.",
              [
                "Choose a hosted provider in API Settings.",
                "Re-run POST /api/self/fix/generate with the same patternId and codeContext.",
              ],
            );

          // ---- ask the model -------------------------------------------------
          // Whole-context fixes: an issue workspace knows who depends on this file,
          // what a change reaches, what broke here before and why. That context
          // belongs in the prompt — but it must never enter `codeContext`, which
          // is the exact text the answer is parsed and diffed against. Sending
          // prose as the baseline would make a good answer fail validation, or
          // worse, make a prose answer look like a fix.
          const extraContext = typeof body["extraContext"] === "string" ? body["extraContext"].trim() : "";
          const prompt = [
            `PATTERN: ${patternName} (${patternId}, severity: ${severity})`,
            filePath ? `FILE: ${filePath}` : "",
            "",
            ...(extraContext ? ["CONTEXT FROM THE ISSUE AND THE CODEBASE:", extraContext, ""] : []),
            "ORIGINAL SOURCE (edit only this):",
            codeContext,
            "",
            "Return the corrected source for this file. Code only.",
          ]
            .filter(Boolean)
            .join("\n");

          let candidate: string;
          try {
            candidate = await chatWithUserKey(model, CODE_SYSTEM, prompt);
          } catch (error) {
            const status = error instanceof AiKeyError ? error.status : 500;
            return noFix(
              request,
              {
                patternId,
                patternName,
                severity,
                provider,
                needsKey: status === 401 || status === 428,
              },
              error instanceof AiKeyError
                ? error.message
                : "Napier could not complete that request. Please try again.",
              [
                "Open API Settings and check the provider key.",
                "Re-run POST /api/self/fix/generate with the same patternId and codeContext.",
              ],
            );
          }

          // ---- validate before anything is called a fix ----------------------
          const result = await validateFix(candidate, codeContext);

          if (!result.ok)
            return Response.json(
              {
                success: false,
                generationSucceeded: false,
                patternId,
                patternName,
                severity,
                provider,
                needsKey: false,
                error: "The model returned something that is not a usable fix.",
                validation: {
                  ok: false,
                  reasons: result.reasons,
                  parseError: result.parseError,
                  changedLines: result.changedLines,
                },
                howToEnable: [
                  "The model's answer was rejected before it could be stored.",
                  "Re-run to get a different candidate, or fix the pattern by hand.",
                ],
                engineVersion: "v5 (self-healing, real LLM)",
              },
              { status: 200, headers: { "cache-control": "no-store" } },
            );

          return Response.json(
            {
              success: true,
              generationSucceeded: true,
              patternId,
              patternName,
              severity,
              ...(filePath ? { filePath } : {}),
              fixedCode: result.code,
              diff: fixDiff(codeContext.trim(), result.code),
              changedLines: result.changedLines,
              ...(truncatedTo
                ? {
                    truncatedContext: true,
                    truncatedTo,
                    warning:
                      "The source sent to the model was capped so the request would go through. The fix covers that portion only — review the rest of the file.",
                  }
                : {}),
              provider,
              validation: {
                ok: true,
                reasons: [],
                parseError: null,
                changedLines: result.changedLines,
              },
              nextSteps: [
                "Review the diff above before applying anything.",
                "Run POST /api/precommit/guard with the file you are about to change.",
                "POST /api/self/fix/apply to commit the fix and record it in consequence memory.",
                "POST /api/self/bugs with { recall: true } to confirm the pattern is remembered.",
              ],
              generatedAt: new Date().toISOString(),
              engineVersion: "v5 (self-healing, real LLM)",
            },
            { status: 200, headers: { "cache-control": "no-store" } },
          );
        } catch (error) {
          return Response.json(
            {
              success: false,
              generationSucceeded: false,
              patternId,
              patternName,
              severity,
              needsKey: false,
              error: error instanceof Error ? error.message : "Fix generation failed.",
              engineVersion: "v5 (self-healing, real LLM)",
            },
            { status: 500 },
          );
        }
      },
    },
  },
});