import { readFileSync, writeFileSync } from "node:fs";
const path = "src/components/NykstBoard.tsx";
let text = readFileSync(path, "utf8").replace(/\r\n/g, "\n");

// 1. All three tabs on both variants.
text = text.replace(
  '{(variant === "dashboard" ? (["features", "team"] as const) : (["features", "team", "evidence"] as const)).map((tab) => (',
  '{(["features", "team", "evidence"] as const).map((tab) => (',
);

// 2. Website rows are descriptive only (no navigation).
text = text.replace(
  `                      onClick={() => {
                        onClose?.();
                        void navigate({ to: feature.to as never });
                      }}`,
  `                      onClick={() => {
                        if (variant === "agent") {
                          onClose?.();
                          void navigate({ to: feature.to as never });
                        }
                      }}`,
);
text = text.replace(
  'onClick={() => void navigate({ to: feature.to as never })}\n                      className="hover:bg-primary/5',
  'onClick={() => {\n                        if (variant === "agent") void navigate({ to: feature.to as never });\n                      }}\n                      className="hover:bg-primary/5',
);

// 3. Website evidence tab: an explanation, not a lookup.
const marker = `      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto p-3 space-y-3">`;
const dashboard = `      ) : variant === "dashboard" ? (
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
          <p className="text-muted-foreground px-1 text-[11px] leading-relaxed">
            Nykst answers with facts and evidence — never a story. Inside your coding agent this view
            looks up any file; here it shows what each group means.
          </p>
          {[
            { title: "Risk", blurb: "What history says about this area.", example: "11 dependent files have no covering test · 4 of 6 changes here broke something" },
            { title: "Contracts", blurb: "Who depends on this, and what it reaches.", example: "Exports formatTotal · 14 callers across 3 repos · reads the users table" },
            { title: "Structure", blurb: "How this part fits — and where it is tangled.", example: "12 direct importers · part of an import cycle · changed together 9 times but never imports it" },
            { title: "Operations", blurb: "What this code actually serves.", example: "An API route · calls Supabase (file:line evidence) · 53 external packages" },
          ].map((group) => (
            <section key={group.title} className="border-border rounded-xl border p-3">
              <h3 className="text-xs font-semibold">{group.title}</h3>
              <p className="text-muted-foreground mt-0.5 text-[10px]">{group.blurb}</p>
              <p className="text-primary mt-2 font-mono text-[10px] leading-relaxed">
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
if (!text.includes(marker)) {
  console.log("evidence marker missing");
  process.exit(1);
}
text = text.replace(marker, dashboard);
writeFileSync(path, text);
console.log("split applied safely");