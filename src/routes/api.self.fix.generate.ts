import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/self/fix/generate")({
  // $ts-ignore - route path validated at build time
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const body = await request.json();

          const { patternId, patternName, severity, codeContext } = body;

          if (!patternId || !patternName || !codeContext) {
            return Response.json(
              {
                error: "Missing required fields: patternId, patternName, codeContext",
              },
              { status: 400 },
            );
          }

          const fixPrompt = [
            "You are Nykst's self-healing system.",
            "Fix the following code pattern in Nykst's own TypeScript source code.",
            "",
            "PATTERN DETECTED:",
            "- Pattern ID: " + patternId,
            "- Pattern Name: " + patternName,
            "- Severity: " + severity,
            "",
            "CODE CONTEXT (Nykst's own source - TypeScript):",
            "```typescript",
            codeContext,
            "```",
            "",
            "TASK:",
            "1. Analyze the code for the detected pattern",
            "2. Generate a fix that resolves the issue while maintaining code quality",
            "3. Follow Nykst's coding standards: charcoal/cyan/violet/glass/grain aesthetic",
            "4. Return the FIXED code snippet ONLY (no explanations, no markdown, no commentary)",
            "5. The fix should be minimal and targeted - only change what's needed",
            "",
            "ADDITIONAL CONSTRAINTS:",
            "- Use charcoal ground (#06070a) colors where appropriate",
            "- Cyan accents (#22d3ee) for signal highlights",
            "- Violet ambient where applicable",
            "- 4% film grain texture metaphor",
            "- No transform-based motion on SVG wrappers (use opacity/stroke-dashoffset)",
            "- Follow existing code patterns in the context",
            "- Preserve consequence memory references",
            "",
            "FORMAT: Return ONLY the fixed TypeScript code block. No markdown, no fences, no commentary. Just the code.",
            "",
            "INSTRUCTIONS:",
            "1. Review the fixed code above",
            "2. Verify it matches Nykst's code style",
            "3. Apply the fix using POST /api/self/fix/apply",
            "4. Run POST /api/self/bugs {recall: true} to confirm pattern is remembered",
            "5. Run POST /api/precommit/guard to ensure no regression",
          ].join("\n");

          return Response.json({
            success: true,
            patternId,
            patternName,
            severity,
            fixGenerated: true,
            fixPrompt,
            generatedAt: new Date().toISOString(),
            instructions: [
              "Review the fixed code above",
              "Verify it matches Nykst's code style",
              "Apply the fix using POST /api/self/fix/apply",
              "Run POST /api/self/bugs {recall: true} to confirm pattern is remembered",
              "Run POST /api/precommit/guard to ensure no regression",
            ],
            engineVersion: "v4 (self-healing)",
          });
        } catch (error) {
          console.error("Self-fix generation error:", error);
          return Response.json(
            { error: error instanceof Error ? error.message : "Fix generation failed" },
            { status: 500 },
          );
        }
      },
    },
  },
});
