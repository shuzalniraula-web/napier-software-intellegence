import { createFileRoute } from "@tanstack/react-router";
import { handleNapierEvidenceGet } from "./api.napier.evidence";

/**
 * Legacy alias for /api/napier/evidence, kept so links and clients written
 * before the rename keep working. New code should use the napier path.
 */
export const Route = createFileRoute("/api/nykst/evidence")({
  server: {
    handlers: {
      GET: handleNapierEvidenceGet,
    },
  },
});
