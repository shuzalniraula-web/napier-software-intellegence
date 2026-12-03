import { readFileSync, writeFileSync } from "node:fs";
const path = "src/components/NykstBoard.tsx";
let text = readFileSync(path, "utf8").replace(/\r\n/g, "\n");

// Dashboard gets all three tabs too.
text = text.replace(
  '{(variant === "dashboard" ? (["features", "team"] as const) : (["features", "team", "evidence"] as const)).map((tab) => (',
  '{(["features", "team", "evidence"] as const).map((tab) => (',
);

// Static descriptive feature rows on the website board.
text = text.replace(
  `                    <button
                      key={feature.id}
                      type="button"
                      onClick={() => {
                        onClose?.();
                        void navigate({ to: feature.to as never });
                      }}
                      className="border border-transparent hover:border-primary/30 hover:bg-primary/5 flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors"
                    >
                      <Icon className="text-primary size-4 shrink-0" />
                      <span className="min-w-0">
                        <span className="block text-xs font-semibold">{feature.title}</span>
                        <span className="text-muted-foreground block truncate text-[11px]">{feature.detail}</span>
                      </span>
                      <ArrowRight className="text-muted-foreground ml-auto size-3.5 shrink-0" />
                    </button>`,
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
);

// Website team features are descriptive too.
text = text.replace(
  `                    <button
                      key={feature.id}
                      type="button"
                      onClick={() => void navigate({ to: feature.to as never })}
                      className="hover:bg-primary/5 flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors"
                    >
                      <Icon className="text-primary size-4 shrink-0" />
                      <span className="min-w-0">
                        <span className="block text-xs font-semibold">{feature.title}</span>
                        <span className="text-muted-foreground block truncate text-[11px]">{feature.detail}</span>
                      </span>
                      <ArrowRight className="text-muted-foreground ml-auto size-3.5 shrink-0" />
                    </button>`,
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
);

// On the website the evidence tab explains the four groups with examples — no lookup.
const evidenceStart = text.indexOf('      ) : (\n        <div className="min-h-0 flex-1 overflow-y-auto p-3 space-y-3">');
const evidenceEnd = text.indexOf('      )}\n    </div>\n  );', evidenceStart);
if (evidenceStart < 0 || evidenceEnd < 0) {
  console.log("evidence branch not found");
  process.exit(1);
}
const evidenceBranch = `      ) : variant === "dashboard" ? (
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
          <p className="text-muted-foreground px-1 text-[11px] leading-relaxed">
            Nykst answers with facts and evidence — never a story. Inside your coding agent this view
            looks up any file; here it shows you what each group means.
          </p>
          {[
            {
              title: "Risk",
              blurb: "What history says about this area.",
              example: "11 dependent files have no covering test · 4 of 6 changes here broke something",
            },
            {
              title: "Contracts",
              blurb: "Who depends on this, and what it reaches.",
              example: "Exports formatTotal · 14 callers across 3 repos · reads the users table",
            },
            {
              title: "Structure",
              blurb: "How this part fits — and where it is tangled.",
              example: "12 direct importers · part of an import cycle · changed together 9 times but never imports it",
            },
            {
              title: "Operations",
              blurb: "What this code actually serves.",
              example: "An API route · calls Supabase (file:line evidence) · 53 external packages",
            },
          ].map((group) => (
            <section key={group.title} className="border-border rounded-xl border p-3">
              <h3 className="text-xs font-semibold">{group.title}</h3>
              <p className="text-muted-foreground mt-0.5 text-[10px]">{group.blurb}</p>
              <p className="mt-2 font-mono text-[10px] leading-relaxed text-primary">
                {group.example}
              </p>
            </section>
          ))}
          <p className="text-muted-foreground px-1 text-[10px]">
            What Nykst cannot see — tests, traffic or cost — it says plainly instead of guessing.
          </p>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto p-3 space-y-3">`;
text = text.slice(0, evidenceStart) + evidenceBranch + text.slice(evidenceEnd + '        <div className="min-h-0 flex-1 overflow-y-auto p-3 space-y-3">'.length);
writeFileSync(path, text);
console.log("board split complete");