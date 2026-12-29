import { createFileRoute } from "@tanstack/react-router";
import skillMd from "../../.claude/skills/napier/SKILL.md?raw";

/**
 * GET /api/skills/napier — the canonical Napier Agent Skill as a download.
 * The content is imported from .claude/skills/napier/SKILL.md at build time,
 * so the installed skill can never drift from the repo copy Claude Code
 * (and this repo's own .claude/skills/napier/) uses.
 *
 *   mkdir -p ~/.claude/skills/napier
 *   curl -fsSL {origin}/api/skills/napier -o ~/.claude/skills/napier/SKILL.md
 */
export const Route = createFileRoute("/api/skills/napier")({
  server: {
    handlers: {
      GET: () =>
        new Response(skillMd, {
          status: 200,
          headers: {
            "content-type": "text/markdown; charset=utf-8",
            "content-disposition": 'attachment; filename="SKILL.md"',
            "cache-control": "public, max-age=300",
          },
        }),
    },
  },
});
