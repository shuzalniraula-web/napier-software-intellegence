import { useEffect, useRef, useState } from "react";

/**
 * Reveals a setup snippet one character at a time — the way a terminal writes
 * itself into existence. The rhythm breathes: punctuation and line breaks hold
 * a beat longer, so it reads as a system answering, not a progress bar.
 *
 * The reveal is text-only (no layout animation, no reflow of the page) and a
 * single requestAnimationFrame loop, so it stays smooth even while scrolling.
 * Reduced-motion visitors see the complete snippet immediately.
 */
export function TypedCode({ code, onDone }: { code: string; onDone?: () => void }) {
  const reduced =
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const [count, setCount] = useState(reduced ? code.length : 0);
  const index = useRef(reduced ? code.length : 0);
  const doneRef = useRef(false);

  useEffect(() => {
    if (reduced) {
      onDone?.();
      return;
    }
    let frame = 0;
    let start = 0;
    let last = 0;
    let credit = 0;
    index.current = 0;
    setCount(0);
    doneRef.current = false;

    // A terminal boots before it writes. The wait lets the tap and the
    // panel's spring arrival register before the code starts landing.
    const BOOT_BEAT = 340;
    // Deliberately unhurried: each character is legible, punctuation and
    // braces hold, and a new line pauses like a system thinking.
    const delayFor = (ch: string) => {
      if (ch === "\n") return 95;
      if (ch === "{" || ch === "}") return 52;
      if (ch === "," || ch === ":") return 34;
      return 16;
    };

    const step = (now: number) => {
      if (!start) start = now;
      if (now - start < BOOT_BEAT) {
        frame = requestAnimationFrame(step);
        return;
      }
      const delta = last ? Math.min(now - last, 80) : 0;
      last = now;
      credit += delta;
      let next = index.current;
      while (next < code.length) {
        const cost = delayFor(code[next]!);
        if (credit < cost) break;
        credit -= cost;
        next += 1;
      }
      if (next !== index.current) {
        index.current = next;
        setCount(next);
      }
      if (next < code.length) frame = requestAnimationFrame(step);
      else if (!doneRef.current) {
        doneRef.current = true;
        onDone?.();
      }
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
    // onDone is intentionally excluded: it is a one-shot notification, not
    // a dependency that should restart the typing loop mid-reveal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, reduced]);

  const typed = code.slice(0, count);
  const typing = count < code.length;

  return (
    <div className="relative">
      <pre className="overflow-x-auto pt-2 font-mono text-[12px] leading-relaxed whitespace-pre">
        <code>{typed}</code>
        {typing && (
          <span className="text-primary ml-0.5 inline-block h-[1.1em] w-[0.5em] translate-y-[0.15em] bg-cyan-300/80 animate-pulse" />
        )}
      </pre>
      {/* A quiet hairline that fills as the code lands — the only motion is
          scaleX on a compositor layer. */}
      <div className="absolute inset-x-0 bottom-0 h-px overflow-hidden bg-white/5">
        <div
          className="from-primary/10 via-primary/70 to-primary/10 h-full origin-left bg-gradient-to-r"
          style={{
            transform: `scaleX(${code.length ? count / code.length : 1})`,
            transition: "transform 90ms linear",
          }}
        />
      </div>
    </div>
  );
}
