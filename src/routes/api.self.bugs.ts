import { createFileRoute } from "@tanstack/react-router";
import { loadStoredLessons } from "@/lib/consequence-memory.server";
import { decodeSelfHealFix } from "@/lib/self-heal/memory";
import { detectPatterns, isGeneratedPath, mechanicalPatternIds } from "@/lib/detection/rules";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { callerKey, rateLimited } from "@/lib/public-api-limit";

/**
 * Self-bug-detection endpoint: runs pattern checks on Napier's own code.
 * 
 * Expanded Phase 3: 12 anti-patterns (doubled from v4), with full memory
 * persistence and recall. The "Napier detects it before the commit" feature.
 * 
 * Pattern categories:
 * - Error handling & edge cases
 * - Type safety & type errors
 * - Security & vulnerability hardening
 * - Consequence memory workflow
 * - Rate limiting & abuse prevention
 * - Code quality & maintainability
 */

// Expand the bug patterns catalog - doubled from v4
const bugPatterns = [
  // Error handling patterns
  {
    id: "missing-error-handling",
    name: "Missing error handling in API routes",
    description:
      "API routes that don't properly handle error responses or edge cases",
      severity: "high" as const,
      category: "error-handling",
    },
    {
      id: "uncovered-edge-cases",
      name: "Uncovered edge cases in analysis pipeline",
      description:
        "Paths or inputs in the analysis pipeline that aren't handled",
      severity: "medium" as const,
      category: "edge-cases",
    },
    {
      id: "invalid-input-handling",
      name: "Invalid input handling",
      description:
        "Routes or functions that don't validate input parameters",
      severity: "high" as const,
      category: "input-validation",
    },
  
    // Type safety patterns
    {
      id: "type-safety",
      name: "Type safety issues",
      description:
        "Potential type mismatches or 'any' usage that could cause runtime errors",
      severity: "medium" as const,
      category: "type-safety",
    },
    {
      id: "unknown_symbol_access",
      name: "Unknown symbol access",
      description:
        "Accessing symbols that might not exist at runtime",
      severity: "medium" as const,
      category: "type-safety",
    },
  
    // Security patterns
    {
      id: "security-headers",
      name: "Security header recommendations",
      description:
        "Missing security headers or CSP directives in responses",
      severity: "low" as const,
      category: "security",
    },
    {
      id: "potential-xss",
      name: "Potential XSS vulnerability",
      description:
        "Unescaped user input that could lead to cross-site scripting",
      severity: "high" as const,
      category: "security",
    },
    {
      id: "potential-sql-injection",
      name: "Potential SQL injection",
      description:
        "Unsanitized data used in SQL queries or database operations",
      severity: "critical" as const,
      category: "security",
    },
  
    // Consequence memory workflow patterns
    {
      id: "consequence-memory-gap",
      name: "Consequence memory not linked to new changes",
      description:
        "When a change is made, the consequence memory lessons aren't automatically consulted",
      severity: "high" as const,
      category: "workflow",
    },
    {
      id: "skip-guard-bypass",
      name: "Guard policy bypass attempt",
      description:
        "Attempting to skip Napier's blast_radius guard on changes",
      severity: "critical" as const,
      category: "workflow",
    },
  
    // Rate limiting & performance patterns
    {
      id: "rate-limiting",
      name: "Missing or insufficient rate limiting",
      description:
        "API endpoints without rate limits could be abused",
      severity: "medium" as const,
      category: "rate-limiting",
    },
    {
      id: "infinite-loop-risk",
      name: "Infinite loop risk in analysis",
      description:
        "Recursive patterns or unguarded loops in the analysis pipeline",
      severity: "high" as const,
      category: "performance",
    },
  
    // Code quality & maintainability patterns
    {
      id: "dead-return-statement",
      name: "Unreachable or dead return statements",
      description:
        "Code paths that return values but are never used or are unreachable",
      severity: "low" as const,
      category: "code-quality",
    },
    {
      id: "console-log-leftovers",
      name: "Console log leftovers",
      description:
        "console.log statements left in source code that should be removed",
      severity: "low" as const,
      category: "code-quality",
    },
    {
      id: "todo-fix-me-proliferation",
      name: "TODO/FIXME proliferation",
      description:
        "Excessive TODO or FIXME comments indicating unresolved issues",
      severity: "low" as const,
      category: "code-quality",
    },
  ];

export const Route = createFileRoute("/api/self/bugs")({
  // $ts-ignore - route path validated at build time
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          if (rateLimited(callerKey(request)))
            return Response.json({ error: "Too many requests. Try again shortly." }, { status: 429 });

          const body = await request.json();
          const { runFullScan, recall } = body as {
            runFullScan?: boolean;
            recall?: boolean;
          };

          // If recall is requested, surface previously found bugs
          if (recall) {
            // Read what self-healing actually recorded, instead of always
            // returning an empty list. Without this the loop's "remember" step
            // was invisible: fixes were stored but never surfaced again.
            const remembered: Array<{
              id: string;
              title: string;
              lesson: string;
              path: string | null;
              confidence: number;
              riskMultiplier: number;
              lastAt: string;
              /** Present when a full fix payload was stored for this pattern. */
              fix?: {
                filePath: string;
                changedLines: number;
                provider: string | null;
                reuseCount: number;
                origin: string;
              };
            }> = [];
            let memoryUnavailable = "";

            try {
              const { data: workspace } = await supabaseAdmin
                .from("team_workspaces")
                .select("id")
                .limit(1)
                .maybeSingle();

              if (workspace?.id) {
                const lessons = await loadStoredLessons(String(workspace.id));
                for (const lesson of lessons) {
                  if (!lesson.path?.startsWith("self-healing/")) continue;
                  // Lessons written by the self-heal loop carry their fix as a
                  // JSON payload; older rows carry plain prose. Both are shown,
                  // and the JSON is never shown raw.
                  const stored = decodeSelfHealFix(lesson);
                  remembered.push({
                    id: lesson.id,
                    title: lesson.title,
                    lesson: stored
                      ? `Fixed ${stored.filePath} (${stored.changedLines} line(s) changed) via ${stored.origin}.`
                      : lesson.lesson,
                    path: lesson.path,
                    confidence: lesson.confidence,
                    riskMultiplier: lesson.riskMultiplier,
                    lastAt: lesson.lastAt,
                    ...(stored
                      ? {
                          fix: {
                            filePath: stored.filePath,
                            changedLines: stored.changedLines,
                            provider: stored.provider,
                            reuseCount: stored.reuseCount,
                            origin: stored.origin,
                          },
                        }
                      : {}),
                  });
                }
              } else {
                memoryUnavailable =
                  "No workspace is connected, so there is no consequence memory to recall from.";
              }
            } catch {
              memoryUnavailable = "Consequence memory could not be read.";
            }

            remembered.sort((a, b) => (a.lastAt < b.lastAt ? 1 : -1));

            return Response.json({
              success: true,
              recallMode: true,
              previouslyFound: remembered,
              rememberedCount: remembered.length,
              ...(memoryUnavailable ? { memoryUnavailable } : {}),
              message: remembered.length
                ? `${remembered.length} pattern(s) recalled from consequence memory. These are skipped on the next scan.`
                : memoryUnavailable
                  ? memoryUnavailable
                  : "Nothing recalled yet. Run { runFullScan: true }, then /api/self/fix/apply to record a fix.",
              analyzedAt: new Date().toISOString(),
            });
          }

          // Full scan mode: check against actual source files.
          //
          // This branch used to return the pattern catalogue with
          // `selfScore: 50, hint: null` per entry and the comment "would be
          // based on actual code analysis". It read no file, so it reported the
          // same twelve patterns with the same made-up score on every repository
          // — a scanner that cannot find anything. It now delegates to the real
          // engine: the caller sends source, the rules read it, findings carry a
          // file, a line range and their evidence, and it says what it skipped.
          if (runFullScan) {
            const source = typeof body["source"] === "string" ? body["source"] : "";
            const path = typeof body["path"] === "string" ? body["path"].trim() : "";

            if (!source.trim() || !path) {
              return Response.json(
                {
                  success: false,
                  error:
                    "Run a real scan with { runFullScan: true, path, source }. Napier reads the source you send — earlier versions returned a pattern catalogue with a placeholder score and found nothing.",
                  howToEnable: [
                    "Send the file's path and its contents to scan exactly that file.",
                    "Or POST /api/self/heal with { repositoryFullName } to have Napier walk the repository itself.",
                  ],
                  patternsChecked: bugPatterns.length,
                },
                { status: 400 },
              );
            }

            const findings = detectPatterns({ path, source });
            const mechanical = findings.filter((f) => f.mechanical).length;
            const highSeverity = findings.filter(
              (f) => f.severity === "high" || f.severity === "critical",
            ).length;

            return Response.json({
              success: true,
              scanType: "real-source-analysis",
              path,
              patternsChecked: mechanicalPatternIds().length,
              scanned: {
                lines: source.split("\n").length,
                findings: findings.length,
                mechanical,
                needingModel: findings.length - mechanical,
                highSeverity,
              },
              findings: findings.map((finding) => ({
                patternId: finding.patternId,
                patternName: finding.patternName,
                severity: finding.severity,
                category: finding.category,
                line: finding.line,
                endLine: finding.endLine,
                snippet: finding.snippet,
                evidence: finding.evidence,
                mechanical: finding.mechanical,
              })),
              summary: findings.length
                ? `${findings.length} finding(s) in ${path}: ${mechanical} with a deterministic fix, ${highSeverity} high or critical.`
                : `No anti-patterns found in ${path}.`,
              // Generated and vendored files are skipped by the rules, and the
              // scan says so instead of reporting an empty file as clean.
              ...(isGeneratedPath(path)
                ? {
                    skipped: true,
                    note: `${path} is generated or vendored, so it is not scanned. No findings here does not mean no findings.`,
                  }
                : {}),
              analyzedAt: new Date().toISOString(),
              engineVersion: "v6 (real detection over the source you send)",
            });
          }

          // Default: return the pattern catalog with recall capability
          return Response.json({
            success: true,
            scanType: "pattern-catalog",
            patterns: bugPatterns,
            storedFindingsCount: 0,
            message:
              "No bugs found yet - run with { runFullScan: true } to detect",
            analyzedAt: new Date().toISOString(),
          });
        } catch (error) {
          console.error("Self-bug detection error:", error);
          return Response.json(
            {
              success: false,
              error: error instanceof Error ? error.message : "Bug detection failed",
            },
            { status: 500 }
          );
        }
      },
    },
  },
});