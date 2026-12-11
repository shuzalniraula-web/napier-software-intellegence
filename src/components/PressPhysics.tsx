import { useEffect } from "react";
import {
  FIXED_DT,
  MAX_FRAME_DT,
  PRESS_TUNING,
  RELEASE_TUNING,
  compressionRatio,
  isSettled,
  massFromArea,
  pointerSpeed,
  resolveSpring,
  springStep,
  type SpringConfig,
  type SpringState,
} from "@/lib/press-physics";

/**
 * Elements that should react to a press.
 * `[data-press-physics]` lets a component opt in explicitly; the rest are the
 * interactive primitives Napier already uses.
 */
const PRESSABLE_SELECTOR = [
  "button",
  "a[href]",
  "[role='button']",
  "[role='tab']",
  "[role='menuitem']",
  "summary",
  "[data-press-physics]",
].join(", ");

/** Never animate these — they own their own transform or are not really pressed. */
function isExcluded(element: HTMLElement) {
  if (element.closest("[data-press-physics-none]")) return true;
  // A motion component with whileTap owns its own spring — two solvers
  // writing the same `scale` would stutter on every press.
  if (element.closest("[data-motion-tactile]")) return true;
  if (element.getAttribute("aria-disabled") === "true") return true;
  if (element instanceof HTMLInputElement && element.type !== "button" && element.type !== "submit")
    return true;
  if (element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) return true;
  return false;
}

type ActivePress = {
  element: HTMLElement;
  state: SpringState;
  /** Displacement the spring is currently pulled toward (negative = compressed). */
  target: number;
  /** Mass derived from the element's rendered area. */
  mass: number;
  /** True while the finger/mouse is held down. */
  holding: boolean;
  /** Resolved coefficients — computed once per phase, not per simulation step. */
  config: SpringConfig;
  /** Last value written to the element, so we skip redundant style writes. */
  lastScale: number;
  /** Inline scale captured before we touched the element, restored on settle. */
  baseScale: string;
};

/**
 * Global press-physics layer.
 *
 * Mounted once at the app root. It listens on the document so that *every*
 * interactive surface in Napier — landing buttons, graph nodes, mentor controls,
 * team workspace cards — reacts with the same physical timing:
 *
 *   • touch-down responds on the very next frame (no CSS transition delay),
 *   • the element compresses based on real pointer speed and element mass,
 *   • release springs back with a slight, physical overshoot.
 *
 * The animation is written to the standalone `scale` CSS property. Tailwind v4
 * compiles its own scale utilities to that same property, and because it is a
 * separate property from `transform`, it composes with translate/rotate
 * utilities instead of replacing them.
 */
export function PressPhysics() {
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const active = new Set<ActivePress>();
    const samples: { x: number; y: number; t: number }[] = [];
    let frame = 0;
    let lastTime = 0;
    let accumulator = 0;

    const findTarget = (node: EventTarget | null) => {
      if (!(node instanceof Element)) return null;
      const element = node.closest(PRESSABLE_SELECTOR);
      if (!(element instanceof HTMLElement)) return null;
      if (isExcluded(element)) return null;
      return element;
    };

    const onPointerMove = (event: PointerEvent) => {
      samples.push({ x: event.clientX, y: event.clientY, t: event.timeStamp });
      if (samples.length > 12) samples.shift();
    };

    const beginPress = (element: HTMLElement, speed: number) => {
      if (active.size >= 12) return;
      const rect = element.getBoundingClientRect();
      const area = Math.max(1, rect.width * rect.height);
      const mass = massFromArea(area);
      const compression = compressionRatio({ area, speed });

      const firstScale = 1 - compression * 0.35;
      const press: ActivePress = {
        element,
        state: { x: 0, v: 0 },
        target: -compression,
        mass,
        holding: true,
        config: resolveSpring(PRESS_TUNING, mass),
        lastScale: firstScale,
        baseScale: element.style.scale,
      };
      active.add(press);

      // Apply the first frame immediately so the response is felt at 0 ms.
      element.style.willChange = "scale";
      element.style.scale = String(firstScale);
      start();
    };

    const release = (element: HTMLElement) => {
      for (const press of active) {
        if (press.element !== element) continue;
        press.holding = false;
        // Resume from the compressed position with the spring pulling home.
        press.target = 0;
        press.config = resolveSpring(RELEASE_TUNING, press.mass);
      }
    };

    const onPointerDown = (event: PointerEvent) => {
      const element = findTarget(event.target);
      if (!element) return;
      // Only the primary button starts a press.
      if (event.pointerType === "mouse" && event.button !== 0) return;
      beginPress(element, pointerSpeed(samples, event.timeStamp));
    };

    const onPointerUp = (event: PointerEvent) => {
      const element = findTarget(event.target);
      if (element) release(element);
      // A press that ends outside the element still has to release.
      for (const press of [...active]) {
        if (
          press.holding &&
          !(event.target instanceof Node ? press.element.contains(event.target) : false)
        )
          release(press.element);
      }
    };

    const onPointerCancel = () => {
      for (const press of [...active]) release(press.element);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== " " && event.key !== "Enter") return;
      if (event.repeat) return;
      const element = findTarget(event.target);
      if (!element) return;
      beginPress(element, 0);
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key !== " " && event.key !== "Enter") return;
      const element = findTarget(event.target);
      if (element) release(element);
    };

    const step = (now: number) => {
      const delta = lastTime ? Math.min((now - lastTime) / 1000, MAX_FRAME_DT) : FIXED_DT;
      lastTime = now;
      accumulator += delta;

      while (accumulator >= FIXED_DT) {
        accumulator -= FIXED_DT;
        for (const press of active) {
          press.state = springStep(press.state, press.target, press.config, FIXED_DT);
        }
      }

      for (const press of [...active]) {
        const value = 1 + press.state.x;
        if (Math.abs(value - press.lastScale) > 0.0002) {
          press.element.style.scale = String(value);
          press.lastScale = value;
        }

        if (!press.holding && isSettled(press.state)) {
          // Restore whatever scale the element had before the press.
          press.element.style.scale = press.baseScale;
          press.element.style.willChange = "";
          active.delete(press);
        }
      }

      if (active.size) {
        frame = requestAnimationFrame(step);
      } else {
        frame = 0;
        lastTime = 0;
        accumulator = 0;
      }
    };

    const start = () => {
      if (frame) return;
      lastTime = 0;
      frame = requestAnimationFrame(step);
    };

    document.addEventListener("pointermove", onPointerMove, { passive: true });
    document.addEventListener("pointerdown", onPointerDown, { passive: true });
    document.addEventListener("pointerup", onPointerUp, { passive: true });
    document.addEventListener("pointercancel", onPointerCancel, { passive: true });
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("keyup", onKeyUp);

    return () => {
      document.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("pointerup", onPointerUp);
      document.removeEventListener("pointercancel", onPointerCancel);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("keyup", onKeyUp);
      if (frame) cancelAnimationFrame(frame);
      for (const press of active) {
        press.element.style.scale = press.baseScale;
        press.element.style.willChange = "";
      }
      active.clear();
    };
  }, []);

  return null;
}
