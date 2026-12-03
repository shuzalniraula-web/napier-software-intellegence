import { readFileSync, writeFileSync } from "node:fs";
const path = "src/components/NykstBoard.tsx";
let text = readFileSync(path, "utf8").replace(/\r\n/g, "\n");

text = text.replace(
  'import type { EvidenceReport } from "@/lib/evidence";',
  `import type { EvidenceReport } from "@/lib/evidence";
import { EVIDENCE_GROUPS, FEATURE_ABOUT } from "@/lib/board-copy";`,
);
text = text.replace(
  'const [evidenceLoading, setEvidenceLoading] = useState(false);',
  'const [evidenceLoading, setEvidenceLoading] = useState(false);\n  const [expanded, setExpanded] = useState<string | null>(null);',
);

// Individual feature row: clickable in website mode, expands in place.
text = text.replace(
  `                    <div
                      key={feature.id}
                      className="border border-transparent hover:border-primary/20 hover:bg-primary/5 flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors"
                    >
                      <Icon className="text-primary size-4 shrink-0" />
                      <span className="min-w-0">
                        <span className="block text-xs font-semibold">{feature.title}</span>
                        <span className="text-muted-foreground block text-[11px] leading-relaxed">
                          {feature.detail}
                        </span>
                      </span>
                      {variant === "agent" ? (
                        <ArrowRight className="text-muted-foreground ml-auto size-3.5 shrink-0" />
                      ) : null}
                    </div>`,
  `                    <div key={feature.id}>
                      <button
                        type="button"
                        aria-expanded={expanded === feature.id}
                        onClick={() => {
                          if (variant === "agent") {
                            onClose?.();
                            void navigate({ to: feature.to as never });
                          } else setExpanded(expanded === feature.id ? null : feature.id);
                        }}
                        className="border border-transparent hover:border-primary/20 hover:bg-primary/5 flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors"
                      >
                        <Icon className="text-primary size-4 shrink-0" />
                        <span className="min-w-0">
                          <span className="block text-xs font-semibold">{feature.title}</span>
                          <span className="text-muted-foreground block text-[11px] leading-relaxed">
                            {feature.detail}
                          </span>
                        </span>
                        {variant === "agent" ? (
                          <ArrowRight className="text-muted-foreground ml-auto size-3.5 shrink-0" />
                        ) : (
                          <span className="text-muted-foreground ml-auto text-[10px]">
                            {expanded === feature.id ? "−" : "+"}
                          </span>
                        )}
                      </button>
                      {variant === "dashboard" && expanded === feature.id && (
                        <p className="text-muted-foreground border-primary/20 mx-3 mb-2 border-l pl-3 text-[11px] leading-relaxed">
                          {FEATURE_ABOUT[feature.id]}
                        </p>
                      )}
                    </div>`,
);

// Team feature row: same treatment.
text = text.replace(
  `                    <div
                      key={feature.id}
                      className="hover:bg-primary/5 flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors"
                    >
                      <Icon className="text-primary size-4 shrink-0" />
                      <span className="min-w-0">
                        <span className="block text-xs font-semibold">{feature.title}</span>
                        <span className="text-muted-foreground block text-[11px] leading-relaxed">
                          {feature.detail}
                        </span>
                      </span>
                    </div>`,
  `                    <div key={feature.id}>
                      <button
                        type="button"
                        aria-expanded={expanded === feature.id}
                        onClick={() => setExpanded(expanded === feature.id ? null : feature.id)}
                        className="hover:bg-primary/5 flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors"
                      >
                        <Icon className="text-primary size-4 shrink-0" />
                        <span className="min-w-0">
                          <span className="block text-xs font-semibold">{feature.title}</span>
                          <span className="text-muted-foreground block text-[11px] leading-relaxed">
                            {feature.detail}
                          </span>
                        </span>
                        <span className="text-muted-foreground ml-auto text-[10px]">
                          {expanded === feature.id ? "−" : "+"}
                        </span>
                      </button>
                      {expanded === feature.id && (
                        <p className="text-muted-foreground border-primary/20 mx-3 mb-2 border-l pl-3 text-[11px] leading-relaxed">
                          {FEATURE_ABOUT[feature.id]}
                        </p>
                      )}
                    </div>`,
);

// Website Evidence tab: click each group to see all its items.
const evStart = text.indexOf('        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">\n          <p className="text-muted-foreground px-1 text-[11px] leading-relaxed">\n            Nykst answers with facts');
const evEnd = text.indexOf('      ) : (\n        <div className="min-h-0 flex-1 overflow-y-auto p-3 space-y-3">', evStart);
if (evStart < 0 || evEnd < 0) {
  console.log("website evidence block missing", evStart, evEnd);
  process.exit(1);
}
const ev = `        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
          <p className="text-muted-foreground px-1 text-[11px] leading-relaxed">
            Click a group to see exactly what it shows. Inside your coding agent this view looks up
            any file; here it explains the four groups.
          </p>
          {EVIDENCE_GROUPS.map((group) => (
            <section key={group.title} className="border-border rounded-xl border p-3">
              <button
                type="button"
                aria-expanded={expanded === group.title}
                onClick={() => setExpanded(expanded === group.title ? null : group.title)}
                className="flex w-full items-center justify-between text-left"
              >
                <span className="text-xs font-semibold">{group.title}</span>
                <span className="text-muted-foreground text-[10px]">
                  {expanded === group.title ? "−" : "+"}
                </span>
              </button>
              <p className="text-muted-foreground mt-0.5 text-[10px]">{group.blurb}</p>
              {expanded === group.title && (
                <div className="mt-3 space-y-2.5">
                  {group.items.map((item) => (
                    <div key={item.label} className="border-border border-l pl-3">
                      <p className="text-[11px] font-medium">{item.label}</p>
                      <p className="text-muted-foreground mt-0.5 text-[10px] leading-relaxed">
                        {item.about}
                      </p>
                      <p className="text-primary mt-1 font-mono text-[10px]">{item.example}</p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          ))}
          <p className="text-muted-foreground px-1 text-[10px]">
            What Nykst cannot see — tests, traffic or cost — it says plainly instead of guessing.
          </p>
        </div>
      `;
text = text.slice(0, evStart) + ev + text.slice(evEnd);
writeFileSync(path, text);
console.log("expandable board built", text.split("\n").length, "lines");