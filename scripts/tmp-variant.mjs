import { readFileSync, writeFileSync } from "node:fs";
const path = "src/components/NykstBoard.tsx";
let text = readFileSync(path, "utf8").replace(/\r\n/g, "\n");

// Add the team feature list after FEATURES.
const anchor = `export function NykstBoard({`;
const teamFeatures = `export const TEAM_FEATURES: Feature[] = [
  { id: "one-system", title: "One system for everyone", detail: "Every person and repository in one living model — not separate tools.", icon: Building2, to: "/team", keywords: "team system people repos" },
  { id: "team-guard", title: "Whole-team guard", detail: "Every change is checked against the other repositories your team owns.", icon: ShieldCheck, to: "/team", keywords: "guard cross repo check change" },
  { id: "shared-memory", title: "Shared consequence memory", detail: "One lesson, learned once from a real outcome and inherited by everyone.", icon: Brain, to: "/team", keywords: "memory lessons outcomes shared" },
  { id: "team-agents", title: "Co Work with team context", detail: "Agents answer from your company's code, history and outcomes — with role lenses.", icon: Sparkles, to: "/team", keywords: "agents cowork roles context" },
  { id: "team-work", title: "Your team's work", detail: "See who touched what, which areas are active, and what moved recently.", icon: GitBranch, to: "/team", keywords: "work contributors activity areas" },
  { id: "company-report", title: "The company scorecard", detail: "How well the guard is really doing, measured against what CI went on to say.", icon: Activity, to: "/company/report", keywords: "report scorecard accuracy company" },
];

`;
if (!text.includes("TEAM_FEATURES")) text = text.replace(anchor, teamFeatures + anchor);

// Variant prop.
text = text.replace(
  'initialRepository = "",\n}: {\n  onClose?: () => void;\n  standalone?: boolean;',
  'initialRepository = "",\n  variant = "agent",\n}: {\n  onClose?: () => void;\n  standalone?: boolean;\n  variant?: "agent" | "dashboard";',
);
text = text.replace(
  'useState<"features" | "team" | "evidence">("features")',
  'useState<"features" | "team" | "evidence">(variant === "dashboard" ? "features" : "features")',
);

// Tab list: dashboard has two tabs named Nykst and Team; agent has three incl. Evidence.
text = text.replace(
  '{(["features", "team", "evidence"] as const).map((tab) => (',
  '{(variant === "dashboard" ? (["features", "team"] as const) : (["features", "team", "evidence"] as const)).map((tab) => (',
);
text = text.replace(
  '{tab === "features" ? "Everything" : tab === "team" ? "Team" : "Evidence"}',
  '{tab === "features" ? (variant === "dashboard" ? "Nykst" : "Everything") : tab === "team" ? "Team" : "Evidence"}',
);

// In dashboard variant, the feature tab shows a split list: individual features,
// and the team tab shows TEAM_FEATURES instead of the panel.
text = text.replace(
  "            {features.map((feature) => {",
  "            {(variant === \"dashboard\" ? FEATURES : features).map((feature) => {",
);
text = text.replace(
  `      ) : section === "team" ? (
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          <NykstTeamPanel />
        </div>`,
  `      ) : section === "team" ? (
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
          {variant === "dashboard" ? (
            <>
              <p className="text-muted-foreground px-1 text-[11px] leading-relaxed">
                Everything a team gets that a single repository cannot: one system, one memory, one guard.
              </p>
              <div className="space-y-1">
                {TEAM_FEATURES.map((feature) => {
                  const Icon = feature.icon;
                  return (
                    <button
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
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <NykstTeamPanel />
          )}
        </div>`,
);

// Evidence tab only in agent variant: fall back to Team when dashboard.
text = text.replace(
  "      ) : (\n        <div className=\"min-h-0 flex-1 overflow-y-auto p-3 space-y-3\">",
  "      ) : (\n        <div className=\"min-h-0 flex-1 overflow-y-auto p-3 space-y-3\">",
);
writeFileSync(path, text);
console.log("variant added");