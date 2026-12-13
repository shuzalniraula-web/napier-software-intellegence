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

/** The system at a glance: one ring, itself at the center, one live node. */
export function OverviewIcon(props: WorkspaceIconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="7" />
      <circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none" />
      <circle cx="16.95" cy="7.05" r="1.6" fill="currentColor" stroke="none" />
    </Svg>
  );
}

/** Attention without alarm: a quiet "i" inside a ring. */
export function IssuesIcon(props: WorkspaceIconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="7.5" />
      <path d="M12 9v4.2" />
      <circle cx="12" cy="16" r="1.25" fill="currentColor" stroke="none" />
    </Svg>
  );
}

/** Collaboration: two rings, interlocked — the brand motif. */
export function CoworkIcon(props: WorkspaceIconProps) {
  return (
    <Svg {...props}>
      <circle cx="9.6" cy="12" r="5.4" />
      <circle cx="14.4" cy="12" r="5.4" />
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
