import { createFileRoute } from "@tanstack/react-router";
import { chatWithUserKey, loadUserKey, platformGeminiKey } from "@/lib/byok.server";
import { json } from "@/lib/integrations/github";
import {
  apiError,
  getTeamIdentity,
  readTeamJson,
  requireWorkspaceMember,
} from "@/lib/team-workspaces.server";
import {
  collectWorkspaceMemoryEvidence,
  rememberAnswer,
} from "@/lib/workspace-memory.server";
import {
  indexWorkspaceMemory,
  semanticMemorySearch,
} from "@/lib/workspace-memory-vector.server";
import { recordObservation } from "@/lib/observability.server";
import {
  answerPrompt,
  deterministicAnswer,
  evidenceWithIds,
  supportedAnswer,
} from "@/lib/workspace-answer";

const ANSWER_DEADLINE_MS = 25_000;

const SYSTEM =
  "You explain a company's software using only the evidence provided. Cite evidence ids exactly as [S1]. Be brief, concrete and calm. If the evidence is insufficient, say what is missing.";

/** One question -> one answer with citations, saved back to company memory. */
export const Route = createFileRoute("/api/team/workspaces/$workspaceId/answer")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        const started = Date.now();
        const observe = (ok: boolean) =>
          void recordObservation({
            workspaceId: params.workspaceId,
            service: "answer",
            durationMs: Date.now() - started,
            ok,
          });
        try {
          const { identity } = await getTeamIdentity(request);
          await requireWorkspaceMember(params.workspaceId, identity);
          const body = await readTeamJson<{ question?: unknown }>(request, 16_384);
          const question =
            typeof body.question === "string" ? body.question.trim().slice(0, 400) : "";
          if (!question) return json({ error: "Ask a question first." }, { status: 400 });

          void indexWorkspaceMemory(params.workspaceId);
          const [semantic, keyword] = await Promise.all([
            semanticMemorySearch(params.workspaceId, question, 12),
            collectWorkspaceMemoryEvidence(params.workspaceId, question, {
              includeRecentFallback: true,
            }),
          ]);
          const seen = new Set<string>();
          const merged = [...semantic, ...keyword].filter((item) => {
            const key = `${item.source}|${item.title}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          });
          const evidence = evidenceWithIds(merged);

          const personal = await loadUserKey(identity.id);
          const key = personal ?? platformGeminiKey();
          const canUseModel = Boolean(key && !key.local);
          let raw = deterministicAnswer(question, evidence);
          let provider = "deterministic";
          let fallbackReason: string | undefined;

          if (canUseModel && key) {
            try {
              const generated = await chatWithUserKey(
                key,
                SYSTEM,
                answerPrompt(question, evidence),
                AbortSignal.timeout(ANSWER_DEADLINE_MS),
              );
              const grounded = supportedAnswer(generated, evidence);
              if (grounded.citedIds.length) {
                raw = grounded.text;
                provider = personal ? personal.provider : `platform:${key.provider}`;
              } else {
                fallbackReason = "The provider returned no verifiable citations.";
              }
            } catch (error) {
              fallbackReason =
                error instanceof Error ? error.message.slice(0, 200) : "The provider was unavailable.";
            }
          } else if (key?.local) {
            fallbackReason = "Local providers run on your machine; this answer uses evidence only.";
          }

          const { text, citedIds } = supportedAnswer(raw, evidence);
          let saved = false;
          try {
            saved = await rememberAnswer({
              workspaceId: params.workspaceId,
              identity,
              question,
              answer: text,
              evidence,
              provider,
            });
          } catch {
            // The answer still works if memory persistence is unavailable.
          }

          observe(true);
          return json({
            answer: text,
            citations: citedIds,
            evidence,
            provider,
            platformFallback: !personal && Boolean(key && !key.local),
            deterministic: provider === "deterministic",
            elapsedMs: Date.now() - started,
            semanticSources: semantic.length,
            saved,
            ...(fallbackReason ? { fallbackReason } : {}),
          });
        } catch (error) {
          observe(false);
          return apiError(error);
        }
      },
    },
  },
});
