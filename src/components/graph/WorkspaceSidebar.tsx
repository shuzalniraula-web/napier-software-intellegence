import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { AlertCircle, Code2, Network, PanelLeftClose, PanelLeftOpen, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";

export type GraphWorkspaceSection = "graph" | "issues" | "cowork" | "virtual-code";

const items = [
  { id: "graph", label: "Graph", icon: Network },
  { id: "issues", label: "Issues", icon: AlertCircle },
  { id: "cowork", label: "Co Work", icon: Sparkles },
  { id: "virtual-code", label: "Virtual Coding", icon: Code2 },
] as const;

export function WorkspaceSidebar({
  active,
  onSelect,
  repository,
}: {
  active: GraphWorkspaceSection;
  onSelect: (section: GraphWorkspaceSection) => void;
  repository?: string;
}) {
  const [collapsed, setCollapsed] = useState(false);

  return (
    <aside
      className={cn(
        "border-border bg-card flex w-full shrink-0 flex-col border-b md:h-screen md:border-r md:border-b-0",
        collapsed ? "md:w-[68px]" : "md:w-56",
      )}
    >
      <div className="border-border flex h-14 shrink-0 items-center justify-between border-b px-3 md:h-16">
        <Link to="/" className="flex min-w-0 items-center gap-2.5" title="Nykst home">
          <span className="glow-ring bg-primary block size-2 shrink-0 rounded-full" />
          {!collapsed && (
            <span className="truncate text-[13px] font-semibold tracking-[0.2em] uppercase">
              Nykst
            </span>
          )}
        </Link>
        <button
          type="button"
          onClick={() => setCollapsed((value) => !value)}
          className="text-muted-foreground hover:bg-surface-2 hover:text-foreground hidden size-8 items-center justify-center rounded-lg transition-colors md:flex"
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          {collapsed ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
        </button>
      </div>

      {repository && (
        <div className="border-border hidden min-w-0 border-b px-3 py-3 md:block">
          <p className="text-muted-foreground text-[10px]">Connected repository</p>
          {!collapsed && <p className="mt-1 truncate text-xs font-medium">{repository}</p>}
          {collapsed && <span className="sr-only">{repository}</span>}
        </div>
      )}

      <nav
        aria-label="Workspace"
        className="flex min-w-0 gap-1 overflow-x-auto p-2 md:flex-1 md:flex-col md:overflow-y-auto"
      >
        {items.map(({ id, label, icon: Icon }) => (
          <button
            type="button"
            key={id}
            onClick={() => onSelect(id)}
            aria-current={active === id ? "page" : undefined}
            aria-label={label}
            title={label}
            className={cn(
              "group flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium transition-colors md:w-full",
              collapsed && "md:justify-center md:px-0",
              active === id
                ? "bg-primary/10 text-primary"
                : "text-muted-foreground hover:bg-surface-2 hover:text-foreground",
            )}
          >
            <Icon className="size-4 shrink-0" />
            <span className={cn("whitespace-nowrap", collapsed && "md:hidden")}>{label}</span>
          </button>
        ))}
      </nav>

      <div className="border-border hidden border-t p-2 md:block">
        <Link
          to="/"
          className={cn(
            "text-muted-foreground hover:bg-surface-2 hover:text-foreground flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs transition-colors",
            collapsed && "justify-center px-0",
          )}
          title="Home"
        >
          <span className="size-4 shrink-0 text-center">⌂</span>
          {!collapsed && <span>Home</span>}
        </Link>
      </div>
    </aside>
  );
}
