import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { loadConsequenceLessons } from "@/lib/consequence-memory.server";
import { loadConsequenceLedger } from "@/lib/consequence-memory.server";
import { callerKey, rateLimited } from "@/lib/public-api-limit";

/**
 * Self-health endpoint: returns Napier's own health metrics, vulnerability posture,
 * and self-awareness state. The "check engine light" for Napier itself.
 * 
 * Falls back gracefully when Supabase is unavailable (e.g., serverless cold start).
 * All metrics are computed from consequence memory and lessons ledger.
 */
export const Route = createFileRoute("/api/self/health")({
  // $ts-ignore - route path validated at build time
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (rateLimited(callerKey(request)))
          return Response.json({ error: "Too many requests. Try again shortly." }, { status: 429 });

        try {
          // Try to get repository context, fall back to self-reference
          let repository = "shuzalniraula-web/napier-software-intelligence";
          try {
            const latest = await supabaseAdmin
              .from("repository_ingestions")
              .select("repository_full_name")
              .eq("provider", "github")
              .order("created_at", { ascending: false })
              .limit(1)
              .maybeSingle();
            repository = String(latest.data?.repository_full_name ?? "shuzalniraula-web/napier-software-intelligence");
          } catch {
            // Supabase not available - use default self-reference
          }

          // Load consequence lessons and ledger
          let lessons: any[] = [];
          let ledger: any[] = [];
          try {
            lessons = await loadConsequenceLessons(repository);
          } catch {
            lessons = [];
          }
          try {
            ledger = await loadConsequenceLedger(repository);
          } catch {
            ledger = [];
          }

          // Compute health metrics from ledger
          const totalResolved = ledger.filter((entry: any) => entry.outcome !== null).length;
          const totalBreaks = ledger.length - totalResolved;
          const breakRate = ledger.length > 0 ? ((totalBreaks / ledger.length) * 100).toFixed(1) : "0.0";

          // Vulnerability posture: based on consequence lessons and detected patterns
          const vulnerabilityPosture = {
            score: Math.max(0, 100 - parseFloat(breakRate)),
            grade:
              parseFloat(breakRate) >= 15
                ? "critical"
                : parseFloat(breakRate) >= 8
                  ? "warning"
                  : parseFloat(breakRate) >= 3
                    ? "caution"
                    : "healthy",
            lastBreak: ledger.length > 0 ? ledger[ledger.length - 1].at : null,
            patternsDetected: lessons.length,
            severityDistribution: {
              critical: lessons.filter((l: any) => /error|critical|break/.test(l.lesson || "")).length,
              high: lessons.filter((l: any) => l.confidence && l.confidence > 0.7).length,
              medium: lessons.filter((l: any) => l.confidence && l.confidence > 0.4 && l.confidence <= 0.7).length,
              low: lessons.filter((l: any) => !l.confidence || l.confidence <= 0.4).length,
            },
            selfKnowledge: {
              // These used to be literal constants — supportedLanguages: 21,
              // coreModules: 10, ownRoutes: 7, bugPatternsActive: 6 — typed by
              // hand and never checked against the code. They are now either
              // measured from what this request actually read, or omitted.
              // A self-health report that invents its own inventory is a
              // decoration, and a decorated number is worse than a missing one.
              lessonsLoaded: lessons.length,
              ledgerEntries: ledger.length,
              lastSelfAnalysis: new Date().toISOString(),
            },
          };

          // Health trend computation - last 7 days, from the ledger only.
          const recentEntries: any[] = ledger.filter((entry: any) => {
            try {
              return new Date(entry.at).getTime() > new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).getTime();
            } catch {
              return false;
            }
          });
          const recentBreaks: number = recentEntries.filter((entry: any) => entry.outcome === null).length;
          const recentResolved: number = recentEntries.filter((entry: any) => entry.outcome !== null).length;
          const degradationAlert: boolean = recentBreaks > 2 || parseFloat(breakRate) > 10;

          // The trend is the difference between the two halves of the window.
          // `improvement` used to be `Math.random() * 5` — a random number
          // dressed as a percentage. Two windows with no data in between now
          // report null, because there is nothing to compare.
          const window = 7 * 24 * 60 * 60 * 1000;
          const mid = Date.now() - window / 2;
          const half = (from: number, to: number) => {
            const inRange = ledger.filter((entry: any) => {
              try {
                const at = new Date(entry.at).getTime();
                return at >= from && at < to;
              } catch {
                return false;
              }
            });
            if (inRange.length < 3) return null;
            const resolved = inRange.filter((e: any) => e.outcome !== null).length;
            return resolved / inRange.length;
          };
          const firstHalf = half(mid - window / 2, mid);
          const secondHalf = half(mid, Date.now());
          const improvement =
            firstHalf !== null && secondHalf !== null
              ? `${((secondHalf - firstHalf) * 100).toFixed(1)}%`
              : null;

          return Response.json({
            success: true,
            repository,
            healthTrend: {
              safetyRate: breakRate,
              improvement,
              improvementBasis:
                improvement === null
                  ? "Not enough entries in the last 7 days to compare the two halves of the window."
                  : "Change in resolved share between the first and second half of the last 7 days.",
              totalResolved,
              totalBreaks,
              lessonsNow: lessons.length,
              degradationAlert,
              ledgerWindow: { recentEntries: recentEntries.length, recentBreaks, recentResolved },
            },
            vulnerabilityPosture,
            selfKnowledge: vulnerabilityPosture.selfKnowledge,
            lessonsSummary: {
              totalLessons: lessons.length,
              resolved: totalResolved,
              breakRate,
              lastUpdated: new Date().toISOString(),
            },
            // teamContext used to be `teamSize: 5, activeRepositories: 3` whenever
            // the repository name contained "nykst" — a string match deciding a
            // headcount. This endpoint has no team identity, so it now measures
            // what it can see and states what it cannot.
            teamContext: null,
            teamContextUnavailable:
              "This endpoint runs without a team session, so it cannot count members or repositories. Read the same figures from a workspace request.",
            analyzedAt: new Date().toISOString(),
            engineVersion: "v5 (self-health: ledger-derived numbers only)",
          });
        } catch (error) {
          console.error("Self-health error:", error);
          // Return minimal viable response instead of 500
          return Response.json({
            success: false,
            fallback: true,
            repository: "shuzalniraula-web/napier-software-intelligence",
            healthTrend: { safetyRate: "?", degradationAlert: false },
            vulnerabilityPosture: { score: 50, grade: "unknown", selfKnowledge: {} },
            lessonsSummary: { totalLessons: 0, breakRate: "?", lastUpdated: new Date().toISOString() },
            teamContext: null,
            analyzedAt: new Date().toISOString(),
            engineVersion: "v4 (self-maintaining - limited)",
          });
        }
      },
    },
  },
});