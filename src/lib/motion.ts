/**
 * One physical vocabulary for the whole app. Every spring-driven interaction
 * reads from here so a button, a card, a dialog and a sheet all feel like they
 * belong to the same device. Values are Motion's spring solver, never CSS
 * easing — the solver is interruptible mid-flight, which is what makes a
 * touch feel immediate instead of scripted.
 */

import type { Transition, Variants } from "motion/react";

/** Buttons, toggles, instant micro-feedback: compressed, immediate settle. */
export const SPRING_TACTILE: Transition = {
  type: "spring",
  stiffness: 500,
  damping: 30,
  mass: 0.8,
};

/** Cards, popovers, dropdowns, dialogs: crisp, controlled overshoot. */
export const SPRING_BOUNCY: Transition = {
  type: "spring",
  stiffness: 420,
  damping: 24,
  mass: 0.9,
};

/** Drawers, sheets, large layout morphs: heavier, unhurried arrival. */
export const SPRING_SHEET: Transition = {
  type: "spring",
  stiffness: 360,
  damping: 32,
  mass: 1.0,
};

/** Props for any motion button/row that owns its own press animation.
 *  `data-motion-tactile` opts it out of the global PressPhysics layer so the
 *  two solvers never write the same `scale` property. */
export const tactile = {
  "data-motion-tactile": "" as const,
  whileHover: { scale: 1.015 },
  whileTap: { scale: 0.96 },
  transition: SPRING_TACTILE,
};

/** Standard entry/exit for conditional overlays, wrapped in AnimatePresence. */
export const bouncyOverlay: Variants = {
  hidden: { opacity: 0, scale: 0.92, y: 12 },
  visible: { opacity: 1, scale: 1, y: 0, transition: SPRING_BOUNCY },
  exit: { opacity: 0, scale: 0.96, y: 8, transition: { ...SPRING_TACTILE, duration: 0.16 } },
};

/** A fast flick dismisses a sheet even after a short drag; distance alone
 *  is not the signal — velocity is. */
export const shouldDismissDrag = (_: unknown, info: { velocity: { y: number; x: number } }) =>
  Math.abs(info.velocity.y) > 500 || Math.abs(info.velocity.x) > 500;
