import { readFileSync, writeFileSync } from "node:fs";
const path = "src/components/NykstBoard.tsx";
let text = readFileSync(path, "utf8").replace(/\r\n/g, "\n");
text = text.replace(
  'useState<"features" | "team">("features")',
  'useState<"features" | "team" | "evidence">("features")',
);
text = text.replace(
  'const [error, setError] = useState("");',
  `const [error, setError] = useState("");
  const [evidencePath, setEvidencePath] = useState(initialPath);
  const [evidence, setEvidence] = useState<EvidenceReport | null>(null);
  const [evidenceLoading, setEvidenceLoading] = useState(false);`,
);
text = text.replace(
  'export function NykstBoard({ onClose, standalone = false }: { onClose?: () => void; standalone?: boolean }) {',
  `export function NykstBoard({
  onClose,
  standalone = false,
  initialPath = "",
  initialRepository = "",
}: {
  onClose?: () => void;
  standalone?: boolean;
  initialPath?: string;
  initialRepository?: string;
}) {`,
);
text = text.replace(
  'import { NykstTeamPanel } from "@/components/team/NykstTeamPanel";',
  `import { NykstTeamPanel } from "@/components/team/NykstTeamPanel";
import type { EvidenceReport } from "@/lib/evidence";`,
);
text = text.replace(
  `{tab === "features" ? "Everything Nykst does" : "Team"}`,
  `{tab === "features" ? "Everything" : tab === "team" ? "Team" : "Evidence"}`,
);
const start = text.indexOf('      ) : (\n        <div className="min-h-0 flex-1 overflow-y-auto p-3">');
const end = text.indexOf("      )}\n    </div>\n  );", start);
if (start < 0 || end < 0) {
  console.log("team branch not found");
  process.exit(1);
}
const replacement = `      ) : tab === "team" ? (
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          <NykstTeamPanel />
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto p-3 space-y-3">
          <p className="text-muted-foreground text-[11px] leading-relaxed">
            Choose a file. Nykst shows facts and evidence — never a story.
          </p>
          <form
            onSubmit={async (event) => {
              event.preventDefault();
              if (!evidencePath.trim()) return;
              setEvidenceLoading(true);
              setEvidence(null);
              try {
                const params = new URLSearchParams({
                  path: evidencePath.trim(),
                  ...(initialRepository ? { repository: initialRepository } : {}),
                });
                const response = await fetch(\`/api/nykst/evidence?\${params}\`);
                const data = await response.json();
                if (!response.ok) throw new Error(data.error ?? "No evidence found.");
                setEvidence(data as EvidenceReport);
              } catch (cause) {
                setError(cause instanceof Error ? cause.message : "No evidence found.");
              } finally {
                setEvidenceLoading(false);
              }
            }}
            className="flex gap-2"
          >
            <input
              value={evidencePath}
              onChange={(event) => setEvidencePath(event.target.value)}
              placeholder="src/lib/billing.ts"
              aria-label="File to inspect"
              className="border-border bg-background min-w-0 flex-1 rounded-lg border px-3 py-2 font-mono text-[11px] outline-none"
            />
            <button
              type="submit"
              className="bg-primary text-primary-foreground rounded-lg px-3 text-[11px] font-semibold"
            >
              Look
            </button>
          </form>
          {evidenceLoading && (
            <p className="text-muted-foreground flex items-center gap-2 text-[11px]">
              <LoaderCircle className="size-3.5 animate-spin" /> Reading the real analysis…
            </p>
          )}
          {error && <p className="text-[11px] text-rose-400">{error}</p>}
          {evidence?.sections.map((section) => (
            <section key={section.title} className="border-border rounded-xl border p-3">
              <h3 className="text-xs font-semibold">{section.title}</h3>
              <p className="text-muted-foreground mt-0.5 text-[10px]">{section.blurb}</p>
              <div className="mt-2 space-y-1.5">
                {section.lines.length ? (
                  section.lines.map((line, i) => (
                    <div key={i}>
                      <p className="text-[11px] leading-relaxed">· {line.text}</p>
                      {line.detail && (
                        <p className="text-muted-foreground mt-0.5 truncate text-[10px]">
                          {line.detail}
                        </p>
                      )}
                    </div>
                  ))
                ) : (
                  <p className="text-muted-foreground text-[10px]">{section.empty}</p>
                )}
              </div>
            </section>
          ))}
        </div>`;
text = text.slice(0, start) + replacement + text.slice(end);
writeFileSync(path, text);
console.log("evidence view added");