import { Link } from "@tanstack/react-router";
import { ArrowRight, Building2, GitBranch, Layers3, UsersRound } from "lucide-react";

/**
 * The team half of the Napier board. In an artifact it carries the real shared
 * services, resources and cross-repo importers behind that answer; in the dock
 * it explains the same system and opens it in one click.
 */
export function NapierTeamPanel({
  services = [],
  resources = [],
  importers = [],
  repository = "",
}: {
  services?: string[];
  resources?: string[];
  importers?: Array<{ repository: string; path: string }>;
  repository?: string;
}) {
  return (
    <section className="border-border bg-card/50 space-y-4 rounded-xl border p-5">
      <header className="space-y-1.5">
        <p className="text-primary flex items-center gap-2 font-mono text-[10px] tracking-normal">
          <Building2 className="size-3" /> Team
        </p>
        <h2 className="text-base font-semibold">Your whole team, in one tab</h2>
        <p className="text-muted-foreground text-xs leading-relaxed">
          Multiple people, multiple repositories, one shared memory. Every change is checked
          against the whole team's code — and what really happened is learned once for everyone.
        </p>
      </header>

      <div className="grid grid-cols-3 gap-2">
        {[
          { value: services.length, label: "shared services", icon: Layers3 },
          { value: resources.length, label: "shared resources", icon: Building2 },
          { value: importers.length, label: "cross-repo importers", icon: GitBranch },
        ].map((stat) => {
          const Icon = stat.icon;
          return (
            <div key={stat.label} className="border-border bg-background rounded-lg border p-3">
              <Icon className="text-primary size-3.5" />
              <p className="mt-2 text-xl font-semibold">{stat.value}</p>
              <p className="text-muted-foreground text-[10px] leading-tight">{stat.label}</p>
            </div>
          );
        })}
      </div>

      {repository && (
        <p className="text-muted-foreground truncate font-mono text-[10px]">
          Change from {repository}
          {importers.length ? ` · checked against ${importers.length} other repo file(s)` : ""}
        </p>
      )}

      {importers.length > 0 && (
        <div className="space-y-1">
          {importers.slice(0, 4).map((item, i) => (
            <p key={i} className="font-mono text-[10px]">
              {item.repository}: {item.path}
            </p>
          ))}
        </div>
      )}

      <div className="space-y-2 border-t border-border pt-4">
        {[
          { icon: UsersRound, text: "Each person works in their own repo with the whole team's context." },
          { icon: GitBranch, text: "Virtual Coding checks your change against every shared repository." },
          { icon: Layers3, text: "Co Work agents answer from the company's real code and outcomes." },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <p key={item.text} className="text-muted-foreground flex gap-2 text-[11px] leading-relaxed">
              <Icon className="text-primary mt-0.5 size-3.5 shrink-0" /> {item.text}
            </p>
          );
        })}
      </div>

      <div className="flex flex-wrap gap-3 text-xs">
        <Link
          to="/team"
          search={{ workspaceId: undefined }}
          className="bg-primary text-primary-foreground inline-flex items-center gap-2 rounded-lg px-3 py-2 font-semibold"
        >
          Open Team Workspace <ArrowRight className="size-3.5" />
        </Link>
        <Link
          to="/mcp"
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 underline underline-offset-4"
        >
          Connect an agent →
        </Link>
      </div>
    </section>
  );
}