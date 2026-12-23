import { useEffect, useState } from "react";
import type { DependencyModel, DepGroup, DepItem } from "@/lib/dependency-model";

/**
 * (^) dependency view, modeled on the reference ribbon layout:
 * USED BY on the left with a straight line into the center node,
 * DEPENDS ON grouped on the right — ribbon thickness = how many real
 * dependencies are inside each group; clicking a group fans out its items.
 * All data comes from buildDependencyModel (stored analysis only).
 */

const MIN_H = 560;
const USED_X = 24;
const USED_W = 190;
const CENTER_CX = 330;
const CENTER_R = 62;
const GROUP_X = 560;
const GROUP_W = 220;
const GROUP_H = 58;
const GROUP_GAP = 18;
const ITEM_X = 835;
const ITEM_W = 330;
const ITEM_H = 36;
const ITEM_GAP = 10;
const USED_VISIBLE = 6;
const ITEMS_VISIBLE_GROUPED = 10;
const ITEMS_VISIBLE_ALL = 6;

function trunc(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, Math.max(0, max - 1))}…`;
}

function wrapLabel(label: string): string[] {
  const words = label.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (next.length <= 13 || !cur) {
      cur = next;
    } else {
      lines.push(cur);
      cur = w;
    }
    if (lines.length >= 2) break;
  }
  if (cur && lines.length < 2) lines.push(cur);
  if (lines.length === 1 && lines[0]!.length > 13) return [trunc(lines[0]!, 13)];
  if (lines.length === 2) lines[1] = trunc(lines[1]!, 13);
  return lines.length ? lines : [trunc(label, 13)];
}

const curve = (x1: number, y1: number, x2: number, y2: number, bend: number) =>
  `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`;

export function DependencyRibbon({
  model,
  onClose,
  onOpenRepo,
  fullIssueHref,
  fullIssueLabel,
}: {
  model: DependencyModel;
  onClose: () => void;
  onOpenRepo?: (repoFull: string) => void;
  /** Optional "open the full issue" link shown in the header (single-repo issues). */
  fullIssueHref?: string | undefined;
  fullIssueLabel?: string | undefined;
}) {
  const [mode, setMode] = useState<"grouped" | "all">("grouped");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const groups = model.groups;
  const usedVisible = model.usedBy.slice(0, USED_VISIBLE);
  const usedMore = model.usedBy.length - usedVisible.length;

  const selected: DepGroup | null =
    groups.find((g) => g.id === selectedId) ?? null;

  // Canvas height follows the tallest column so the drawing fills the frame
  // at any dependency count (in "everything" mode the item column grows it).
  let allItemsH = 0;
  if (mode === "all") {
    for (const g of groups) {
      const rows = Math.min(g.items.length, ITEMS_VISIBLE_ALL);
      allItemsH += 26 + rows * (ITEM_H + ITEM_GAP) + (g.items.length > rows ? ITEM_H + ITEM_GAP : 0);
    }
  }
  const selRows = selected
    ? Math.min(selected.items.length, ITEMS_VISIBLE_GROUPED) +
      (selected.items.length > ITEMS_VISIBLE_GROUPED ? 1 : 0)
    : 0;
  const selStackH = selRows ? selRows * ITEM_H + (selRows - 1) * ITEM_GAP : 0;

  // Left column stack
  const usedRows = usedVisible.length + (usedMore > 0 ? 1 : 0);
  const usedStackH = usedRows ? usedRows * 44 + (usedRows - 1) * 12 : 44;

  // Group column stack
  const groupStackH = groups.length
    ? groups.length * GROUP_H + (groups.length - 1) * GROUP_GAP
    : GROUP_H;

  const H =
    mode === "all"
      ? Math.max(MIN_H, allItemsH + 170)
      : Math.max(MIN_H, Math.max(groupStackH, usedStackH, selStackH) + 170);
  const cy = H / 2;
  const usedStartY = cy - usedStackH / 2;
  const groupStartY = cy - groupStackH / 2;
  const groupY = (i: number) => groupStartY + i * (GROUP_H + GROUP_GAP);
  const groupCy = (i: number) => groupY(i) + GROUP_H / 2;

  const renderUsedItem = (item: DepItem, i: number) => {
    const y = usedStartY + i * 56;
    const clickable = Boolean(item.repoFull && onOpenRepo);
    return (
      <g
        key={item.id}
        className={clickable ? "cursor-pointer" : undefined}
        onClick={() => {
          if (item.repoFull) onOpenRepo?.(item.repoFull);
        }}
      >
        <title>{item.sub ? `${item.label} — ${item.sub}` : item.label}</title>
        <rect
          x={USED_X}
          y={y}
          width={USED_W}
          height={44}
          rx={22}
          fill="var(--surface)"
          stroke="var(--border)"
        />
        <text
          x={USED_X + USED_W / 2}
          y={item.sub ? y + 19 : y + 27}
          textAnchor="middle"
          className="fill-foreground text-[13px] font-medium"
        >
          {trunc(item.label, 22)}
        </text>
        {item.sub && (
          <text
            x={USED_X + USED_W / 2}
            y={y + 34}
            textAnchor="middle"
            className="fill-muted-foreground text-[10px]"
          >
            {trunc(item.sub, 27)}
          </text>
        )}
      </g>
    );
  };

  const renderItemPill = (item: DepItem, x: number, y: number, key: string) => {
    const clickable = Boolean(item.repoFull && onOpenRepo);
    return (
      <g
        key={key}
        className={clickable ? "cursor-pointer" : undefined}
        onClick={() => {
          if (item.repoFull) onOpenRepo?.(item.repoFull);
        }}
      >
        <title>{item.sub ? `${item.label} — ${item.sub}` : item.label}</title>
        <rect
          x={x}
          y={y}
          width={ITEM_W}
          height={ITEM_H}
          rx={10}
          fill="var(--surface-2)"
        />
        <text
          x={x + ITEM_W / 2}
          y={y + ITEM_H / 2 + 4}
          textAnchor="middle"
          className="fill-foreground text-[12.5px]"
        >
          {trunc(item.label, 42)}
        </text>
      </g>
    );
  };

  const renderMorePill = (x: number, y: number, key: string, n: number) => (
    <g key={key}>
      <rect
        x={x}
        y={y}
        width={ITEM_W}
        height={ITEM_H}
        rx={10}
        fill="none"
        stroke="var(--border)"
        strokeDasharray="5 4"
      />
      <text
        x={x + ITEM_W / 2}
        y={y + ITEM_H / 2 + 4}
        textAnchor="middle"
        className="fill-muted-foreground text-[12px]"
      >
        +{n} more
      </text>
    </g>
  );

  // Grouped-mode item column (selected group only), centered on the group.
  let groupedItems: React.ReactNode = null;
  let groupedStartY = 0;
  let groupedStackH = 0;
  if (mode === "grouped" && selected) {
    const gi = groups.indexOf(selected);
    const vis = selected.items.slice(0, ITEMS_VISIBLE_GROUPED);
    const more = selected.items.length - vis.length;
    const rows = vis.length + (more > 0 ? 1 : 0);
    const stackH = rows * ITEM_H + Math.max(0, rows - 1) * ITEM_GAP;
    const startY = Math.max(28, Math.min(groupCy(gi) - stackH / 2, H - 28 - stackH));
    groupedStartY = startY;
    groupedStackH = stackH;
    groupedItems = (
      <>
        <text x={ITEM_X} y={startY - 14} className="fill-muted-foreground text-[10px] font-semibold tracking-widest">
          {selected.label.toUpperCase()}
        </text>
        {vis.map((item, i) => {
          const y = startY + i * (ITEM_H + ITEM_GAP);
          return (
            <g key={item.id}>
              <path
                d={curve(GROUP_X + GROUP_W, groupCy(gi), ITEM_X, y + ITEM_H / 2, 70)}
                fill="none"
                style={{ stroke: "var(--primary)" }}
                strokeWidth={1.6}
                strokeOpacity={0.9}
              />
              {renderItemPill(item, ITEM_X, y, item.id)}
            </g>
          );
        })}
        {more > 0 &&
          renderMorePill(ITEM_X, startY + vis.length * (ITEM_H + ITEM_GAP), "more", more)}
      </>
    );
  }

  // Everything mode: every group's items stacked in one column.
  let allItems: React.ReactNode = null;
  let allItemY = new Map<string, number>();
  let allStartY = 0;
  let allEndY = 0;
  if (mode === "all") {
    let y = 44;
    allStartY = y;
    const nodes: React.ReactNode[] = [];
    groups.forEach((g, gi) => {
      nodes.push(
        <text key={`h-${g.id}`} x={ITEM_X} y={y + 14} className="fill-muted-foreground text-[10px] font-semibold tracking-widest">
          {`${g.label.toUpperCase()} · ${g.items.length}`}
        </text>,
      );
      y += 22;
      const vis = g.items.slice(0, ITEMS_VISIBLE_ALL);
      vis.forEach((item) => {
        allItemY.set(`${gi}:${item.id}`, y + ITEM_H / 2);
        nodes.push(renderItemPill(item, ITEM_X, y, `${gi}-${item.id}`));
        y += ITEM_H + ITEM_GAP;
      });
      if (g.items.length > vis.length) {
        nodes.push(renderMorePill(ITEM_X, y, `more-${g.id}`, g.items.length - vis.length));
        y += ITEM_H + ITEM_GAP;
      }
      y += 10;
    });
    allEndY = y;
    allItems = (
      <>
        {groups.map((g, gi) => {
          const rows = Math.min(g.items.length, ITEMS_VISIBLE_ALL);
          return g.items.slice(0, rows).map((item) => {
            const ty = allItemY.get(`${gi}:${item.id}`) ?? groupCy(gi);
            const isSel = selected?.id === g.id;
            return (
              <path
                key={`l-${gi}-${item.id}`}
                d={curve(GROUP_X + GROUP_W, groupCy(gi), ITEM_X, ty, 70)}
                fill="none"
                style={{ stroke: isSel ? "var(--primary)" : "var(--border)" }}
                strokeWidth={isSel ? 1.8 : 1.2}
                strokeOpacity={isSel ? 0.95 : 0.8}
              />
            );
          });
        })}
        {nodes}
      </>
    );
  }

  const centerLines = wrapLabel(model.centerLabel);

  // Auto-fit: crop the viewBox to what is actually drawn, so the graph fills
  // the available space at any container size instead of floating tiny in a
  // fixed 1200-wide canvas. A minimum window stops a sparse graph from
  // over-zooming into giant text.
  const xs = [USED_X, CENTER_CX - CENTER_R, GROUP_X];
  xs.push(mode === "all" || selected ? ITEM_X + ITEM_W : GROUP_X + GROUP_W);
  const ys = [
    usedStartY,
    usedStartY + usedStackH,
    groupStartY,
    groupStartY + groupStackH,
    cy - CENTER_R,
    cy + CENTER_R,
  ];
  if (mode === "grouped" && selected) ys.push(groupedStartY, groupedStartY + groupedStackH);
  if (mode === "all") ys.push(allStartY, allEndY);
  const pad = 28;
  const minX = Math.min(...xs) - pad;
  const maxX = Math.max(...xs) + pad;
  const minY = Math.min(...ys) - pad;
  const maxY = Math.max(...ys) + pad;
  const vbW = Math.max(maxX - minX, 760);
  const vbH = Math.max(maxY - minY, 320);
  const vbX = (minX + maxX) / 2 - vbW / 2;
  const vbY = (minY + maxY) / 2 - vbH / 2;

  return (
    <div className="animate-rise bg-background absolute inset-0 z-40 flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3">
        <div className="min-w-0">
          <p className="text-sm text-foreground">
            {model.total > 0 ? (
              <>
                <span className="font-semibold">{model.total}</span>{" "}
                {model.total === 1 ? "connection" : "connections"} in {groups.length}{" "}
                {groups.length === 1 ? "group" : "groups"} — thicker line means more inside.
                Click a group to open it.
              </>
            ) : (
              "No connections found for this yet."
            )}
          </p>
          <p className="text-xs text-muted-foreground">
            {model.usedBy.length > 0
              ? `${model.usedByTitle}: ${model.usedBy.length}. `
              : ""}
            {model.hasAnalysis
              ? model.scopeNote
              : "No saved analysis yet — showing basic links only."}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <div
            className="border-border flex rounded-full border p-0.5"
            role="group"
            aria-label="Dependency layout"
          >
            <button
              type="button"
              aria-pressed={mode === "grouped"}
              onClick={() => setMode("grouped")}
              className={`rounded-full px-3.5 py-1.5 text-[12px] font-semibold whitespace-nowrap transition-colors ${mode === "grouped" ? "bg-[#2456c8] text-white" : "text-muted-foreground hover:text-foreground"}`}
            >
              Grouped
            </button>
            <button
              type="button"
              aria-pressed={mode === "all"}
              onClick={() => setMode("all")}
              className={`rounded-full px-3.5 py-1.5 text-[12px] font-semibold whitespace-nowrap transition-colors ${mode === "all" ? "bg-[#2456c8] text-white" : "text-muted-foreground hover:text-foreground"}`}
            >
              Everything at once
            </button>
          </div>
          {fullIssueHref && (
            <a
              href={fullIssueHref}
              target="_blank"
              rel="noreferrer"
              className="border-border text-muted-foreground hover:text-foreground rounded-full border px-3 py-1.5 text-[12px] font-semibold whitespace-nowrap"
            >
              {fullIssueLabel ?? "Open full issue"} ↗
            </a>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dependencies"
            className="border-border text-muted-foreground hover:text-foreground rounded-full border px-3 py-1.5 text-[12px] font-semibold"
          >
            ✕ Close
          </button>
        </div>
      </div>

      <svg viewBox={`${vbX} ${vbY} ${vbW} ${vbH}`} className="h-full w-full flex-1" preserveAspectRatio="xMidYMid meet" role="img" aria-label={`Dependencies of ${model.centerLabel}`}>
        {/* column headers */}
        <text x={USED_X} y={Math.max(24, usedStartY - 16)} className="fill-muted-foreground text-[10px] font-semibold tracking-widest">
          {model.usedByTitle.toUpperCase()}
        </text>
        <text x={GROUP_X} y={Math.max(24, groupStartY - 16)} className="fill-muted-foreground text-[10px] font-semibold tracking-widest">
          DEPENDS ON
        </text>

        {/* used-by straight lines into the center */}
        {usedVisible.map((item, i) => {
          const y = usedStartY + i * 56 + 22;
          const ty = cy + Math.max(-44, Math.min(44, (y - cy) * 0.35));
          return (
            <path
              key={`u-${item.id}`}
              d={curve(USED_X + USED_W, y, CENTER_CX - CENTER_R + 4, ty, 90)}
              fill="none"
              style={{ stroke: "var(--border)" }}
              strokeWidth={2}
            />
          );
        })}

        {/* center -> group ribbons (thickness = real count inside) */}
        {groups.map((g, i) => {
          const sy = cy + (i - (groups.length - 1) / 2) * 12;
          const isSel = selected?.id === g.id;
          return (
            <path
              key={`r-${g.id}`}
              d={curve(CENTER_CX + CENTER_R * 0.68, sy, GROUP_X, groupCy(i), 150)}
              fill="none"
              style={{ stroke: isSel ? "#2f6bf0" : "var(--border)" }}
              strokeWidth={Math.min(22, 3 + g.items.length * 1.5)}
              strokeLinecap="round"
              opacity={isSel ? 1 : 0.85}
            />
          );
        })}

        {groupedItems}
        {allItems}

        {/* used-by cards */}
        {usedVisible.map(renderUsedItem)}
        {usedMore > 0 && (
          <g>
            <rect
              x={USED_X}
              y={usedStartY + usedVisible.length * 56}
              width={USED_W}
              height={44}
              rx={22}
              fill="none"
              stroke="var(--border)"
              strokeDasharray="5 4"
            />
            <text
              x={USED_X + USED_W / 2}
              y={usedStartY + usedVisible.length * 56 + 27}
              textAnchor="middle"
              className="fill-muted-foreground text-[12px]"
            >
              +{usedMore} more
            </text>
          </g>
        )}
        {!model.usedBy.length && (
          <g>
            <rect
              x={USED_X}
              y={cy - 22}
              width={USED_W}
              height={44}
              rx={22}
              fill="none"
              stroke="var(--border)"
              strokeDasharray="5 4"
            />
            <text
              x={USED_X + USED_W / 2}
              y={cy + 4}
              textAnchor="middle"
              className="fill-muted-foreground text-[11px]"
            >
              None found yet
            </text>
          </g>
        )}

        {/* group cards */}
        {groups.map((g, i) => {
          const isSel = selected?.id === g.id;
          return (
            <g
              key={g.id}
              className="cursor-pointer"
              onClick={() => setSelectedId(isSel ? null : g.id)}
            >
              <title>{`${g.label} — ${g.items.length} dependencies`}</title>
              <rect
                x={GROUP_X}
                y={groupY(i)}
                width={GROUP_W}
                height={GROUP_H}
                rx={12}
                fill={isSel ? "var(--surface-2)" : "var(--surface)"}
                stroke={isSel ? "var(--primary)" : "var(--border)"}
                strokeWidth={isSel ? 1.5 : 1}
              />
              <text x={GROUP_X + 16} y={groupY(i) + 25} className="fill-foreground text-[15px] font-semibold">
                {trunc(g.label, 24)}
              </text>
              <text x={GROUP_X + 16} y={groupY(i) + 43} className="fill-muted-foreground text-[11px]">
                {g.items.length} {g.items.length === 1 ? "connection" : "connections"}
              </text>
            </g>
          );
        })}
        {!groups.length && (
          <g>
            <text x={GROUP_X + GROUP_W / 2} y={cy - 6} textAnchor="middle" className="fill-muted-foreground text-[13px]">
              No connections found
            </text>
            <text x={GROUP_X + GROUP_W / 2} y={cy + 16} textAnchor="middle" className="fill-muted-foreground text-[11px]">
              for this yet
            </text>
          </g>
        )}

        {/* center node */}
        <g>
          <title>{model.centerLabel}</title>
          <circle cx={CENTER_CX} cy={cy} r={CENTER_R} fill="#2456c8" />
          {centerLines.map((line, i) => (
            <text
              key={i}
              x={CENTER_CX}
              y={cy - 2 + (i - (centerLines.length - 1) / 2) * 19}
              textAnchor="middle"
              className="fill-white text-[16px] font-bold"
            >
              {line}
            </text>
          ))}
          <text
            x={CENTER_CX}
            y={cy + 34}
            textAnchor="middle"
            fill="rgba(255,255,255,0.75)"
            className="text-[9px]"
          >
            {trunc(model.centerSub, 20)}
          </text>
        </g>
      </svg>
    </div>
  );
}
