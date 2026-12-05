import { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { useLocation } from "@tanstack/react-router";

/**
 * The feeling of opening a workspace. When the route changes, a charcoal
 * sheet with a cyan leading edge sweeps across the screen and exits — the
 * route swap happens behind it, so a destination opens instead of appearing.
 *
 * It is an overlay, never a wrapper: no transform, filter or key ever touches
 * the route's own DOM, so sticky headers and fixed modals inside pages keep
 * their viewport anchoring. The first load never wipes — arriving at Nykst
 * belongs to the entrance animation, not to a navigation.
 */
export function RouteWipe() {
  const pathname = useLocation().pathname;
  const firstLoad = useRef(true);
  const [run, setRun] = useState(0);

  useEffect(() => {
    if (firstLoad.current) {
      firstLoad.current = false;
      return;
    }
    setRun((n) => n + 1);
  }, [pathname]);

  if (run === 0) return null;

  return (
    <motion.div
      key={run}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[120] overflow-hidden"
      initial={{ x: "-100%" }}
      animate={{ x: ["-100%", "0%", "100%"] }}
      transition={{ duration: 0.9, times: [0, 0.44, 1], ease: [0.16, 1, 0.3, 1] }}
    >
      <div className="bg-[#0a0c11]/95 absolute inset-0 backdrop-blur-sm" />
      <div className="absolute inset-y-0 right-0 w-px bg-cyan-300 shadow-[0_0_28px_5px_rgba(34,211,238,0.55)]" />
    </motion.div>
  );
}
