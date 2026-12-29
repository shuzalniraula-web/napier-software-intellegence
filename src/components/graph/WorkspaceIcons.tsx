/**
 * Bespoke workspace glyphs — drawn, not picked from an icon library.
 *
 * One 24×24 grid, one stroke weight, round caps, generous negative
 * space: large shapes, almost no detail, legible at 16px. Each mark is
 * a single geometric idea:
 *   Overview  — a ring with a live node on it (the system, at a glance)
 *   Issues    — an "i" in a ring (attention, without the alarm)
 *   Co Work   — two interlocking rings (the brand's twin-circle motif)
 *   Buildspace— paired chevrons (code, reduced to its essence)
 *   Scorecard — three ascending bars (performance, rising)
 */
import type { ComponentType } from "react";

export type WorkspaceIconProps = {
  size?: number;
  strokeWidth?: number;
  className?: string;
};

export type WorkspaceIcon = ComponentType<WorkspaceIconProps>;

function Svg({
  size = 24,
  strokeWidth = 1.7,
  className,
  children,
}: WorkspaceIconProps & { children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

/** Graph: minimal nodes connected by edges. */
export function OverviewIcon(props: WorkspaceIconProps) {
  return (
    <Svg {...props}>
      <circle cx="6" cy="6.5" r="2.25" />
      <circle cx="18" cy="6.5" r="2.25" />
      <circle cx="12" cy="17.5" r="2.25" />
      <path d="M8.1 7.6l7.8 0" />
      <path d="M7.2 8.5l3.6 6.8" />
      <path d="M16.8 8.5l-3.6 6.8" />
    </Svg>
  );
}

/** Issues: a clean, balanced alert circle. */
export function IssuesIcon(props: WorkspaceIconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 7.25v5.25" />
      <circle cx="12" cy="15.75" r="0.85" fill="currentColor" stroke="none" />
    </Svg>
  );
}

/** Co Work: two people, simple and professional. */
export function CoworkIcon(props: WorkspaceIconProps) {
  return (
    <Svg {...props}>
      <path d="M16 19v-1a3 3 0 0 0-3-3H7a3 3 0 0 0-3 3v1" />
      <circle cx="10" cy="8" r="3" />
      <path d="M21 19v-1a2.5 2.5 0 0 0-2-2.45" />
      <path d="M15.5 5.1a3 3 0 0 1 0 5.8" />
    </Svg>
  );
}

/** Code, reduced to paired chevrons facing each other. */
export function BuildspaceIcon(props: WorkspaceIconProps) {
  return (
    <Svg {...props}>
      <path d="m8 7-4.5 5L8 17" />
      <path d="m16 7 4.5 5L16 17" />
    </Svg>
  );
}

/** Terminal prompt: a window with a chevron and cursor line. */
export function TerminalIcon(props: WorkspaceIconProps) {
  return (
    <Svg {...props}>
      <rect x="3" y="4.5" width="18" height="15" rx="2" />
      <path d="m7 9.5 2.5 2.5L7 14.5" />
      <path d="M12 14.5h5" />
    </Svg>
  );
}

/** Performance, rising: three ascending bars on one baseline. */
export function ScorecardIcon(props: WorkspaceIconProps) {
  return (
    <Svg {...props}>
      <path d="M6.2 13.5v5.3" />
      <path d="M12 9.5v9.3" />
      <path d="M17.8 5.5v13.3" />
    </Svg>
  );
}

/* ---------------- Team workspace glyphs (same grid, same hand) ---------------- */

/** The company: three people-nodes, connected. */
export function CompanyIcon(props: WorkspaceIconProps) {
  return (
    <Svg {...props}>
      <path d="M12 7.7 7.3 15.2M12 7.7l4.7 7.5M8.1 17.8h7.8" />
      <circle cx="12" cy="5.8" r="2" />
      <circle cx="6" cy="17.8" r="2" />
      <circle cx="18" cy="17.8" r="2" />
    </Svg>
  );
}

/** The map: one system, its connections, its nodes. */
export function MapIcon(props: WorkspaceIconProps) {
  return (
    <Svg {...props}>
      <path d="M10.6 10.4 6.8 7M13.4 10.4 17.2 7M12 14v4.2" />
      <circle cx="12" cy="12" r="2.1" />
      <circle cx="5.8" cy="6.2" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="18.2" cy="6.2" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="12" cy="19.4" r="1.6" fill="currentColor" stroke="none" />
    </Svg>
  );
}

/** Activity: the pulse of work moving through the system. */
export function ActivityIcon(props: WorkspaceIconProps) {
  return (
    <Svg {...props}>
      <path d="M3 12h4l2-5 4 10 2-5h6" />
    </Svg>
  );
}

/** Merges: one branch, splitting. */
export function IssuesPrIcon(props: WorkspaceIconProps) {
  return (
    <Svg {...props}>
      <path d="M6 6.5v11" />
      <path d="M18 8a4 4 0 0 1-4 4H6.4" />
      <circle cx="6" cy="5" r="1.7" fill="currentColor" stroke="none" />
      <circle cx="6" cy="19" r="1.7" fill="currentColor" stroke="none" />
      <circle cx="18" cy="5" r="1.7" fill="currentColor" stroke="none" />
    </Svg>
  );
}

/** Consequence memory: lessons, layered. */
export function MemoryIcon(props: WorkspaceIconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="7.5" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none" />
    </Svg>
  );
}

/** Guard policy: the agreed limit, checked. */
export function PolicyIcon(props: WorkspaceIconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="7.5" />
      <path d="m9 12.2 2 2 4-4.2" />
    </Svg>
  );
}

/** Root-cause thread: one origin, rippling out to affected nodes. */
export function ThreadIcon(props: WorkspaceIconProps) {
  return (
    <Svg {...props}>
      <path d="M12 11.2 6.5 17M12 11.2l5.5 5.8M12 13.5v4.5" />
      <circle cx="12" cy="8.6" r="2.1" />
      <circle cx="5.8" cy="17.8" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="18.2" cy="18.2" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="12" cy="19" r="1.5" fill="currentColor" stroke="none" />
    </Svg>
  );
}

/** Upload files: bring code in. */
export function UploadIcon(props: WorkspaceIconProps) {
  return (
    <Svg {...props}>
      <path d="M12 15.5V4.5" />
      <path d="m7.5 8.5 4.5-4.5 4.5 4.5" />
      <path d="M4 16.5v2A1.5 1.5 0 0 0 5.5 20h13A1.5 1.5 0 0 0 20 18.5v-2" />
    </Svg>
  );
}
