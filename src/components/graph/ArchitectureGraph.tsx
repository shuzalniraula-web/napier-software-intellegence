import { useMemo } from "react";
import { GraphCanvas, type NodeSignal } from "@/components/graph/GraphCanvas";
import type { GraphNode } from "@/lib/graph-data";

const emptyBlast = { services: 0, modules: 0, files: 0, teams: 0, level: "Low" as const };

function blankCenter(id: string, label: string, kind: GraphNode["kind"]): GraphNode {
  return {
    id,
    label,
    kind,
    summary: "",
    owners: [],
    dependencies: [],
    dependents: [],
    blast: { ...emptyBlast },
    expandable: false,
  };
}

type ArchitectureGraphProps = {
  nodes: GraphNode[];
  edges: Array<{ from: string; to: string; kind?: string }>;
  radial: boolean;
  title: string;
  subtitle: string;
  onNodeClick: (node: GraphNode) => void;
  height: number;
  showLegend: boolean;
};

export function ArchitectureGraph({
  nodes,
  edges,
  radial = false,
  title,
  subtitle,
  onNodeClick,
  height = 400,
  showLegend = false,
}: ArchitectureGraphProps) {
  const childKind = nodes[0]?.kind ?? "module";
  const center = nodes[0] ?? blankCenter("root", "Root", "module");

  const nodeSignals = useMemo<Record<string, NodeSignal>>(() => ({}), [nodes]);

  return (
    <div className="graph-container" style={{ height: `${height}px` }}>
      <div className="graph-header mb-2">
        <h3 className="text-sm font-semibold text-primary">{title}</h3>
        <p className="text-xs text-muted-foreground">{subtitle}</p>
        {showLegend && <Legend />}
      </div>
      <div className="graph-canvas" style={{ height: `${height - 60}px` }}>
        <GraphCanvas
          center={center}
          nodes={nodes}
          childKind={childKind}
          onSelect={onNodeClick}
          onInspect={() => {}}
          selectedId={undefined}
          technical={false}
          nodeSignals={nodeSignals}
        />
      </div>
    </div>
  );
}

function Legend() {
  return (
    <div className="flex gap-2 text-[10px] text-muted-foreground">
      <div className="flex items-center gap-1">
        <span className="w-2 h-2 rounded-full bg-primary" /> Service
      </div>
      <div className="flex items-center gap-1">
        <span className="w-2 h-2 rounded-full bg-secondary" /> Data Resource
      </div>
    </div>
  );
}