import { useEffect, useRef } from "react";

/**
 * Rotating dotted sphere — the Buildspace centerpiece.
 *
 * ~700 points on a Fibonacci sphere, projected and depth-shaded on a
 * 2D canvas. Point colour is fixed in SCREEN space (cyan upper-left →
 * violet lower-right), so as the sphere turns the hues sweep across it,
 * exactly like the reference. Hover speeds the rotation up; reduced
 * motion renders one static frame. DPR-aware, pauses offscreen.
 */
export function DottedOrb({ className }: { className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const SIZE = 220;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = SIZE * dpr;
    canvas.height = SIZE * dpr;
    ctx.scale(dpr, dpr);

    // Fibonacci sphere points.
    const N = 680;
    const pts: Array<[number, number, number]> = [];
    const golden = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < N; i++) {
      const y = 1 - (i / (N - 1)) * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = golden * i;
      pts.push([Math.cos(theta) * r, y, Math.sin(theta) * r]);
    }
    // Deterministic per-point size jitter (stable across frames).
    const jitter = pts.map((_, i) => 0.75 + ((i * 37) % 10) / 22);

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const C = SIZE / 2;
    const R = SIZE * 0.36;
    let raf = 0;
    let angle = 0.6;
    let speed = 0.0016;
    let targetSpeed = speed;
    let visible = true;

    const cyan: [number, number, number] = [103, 232, 249];
    const violet: [number, number, number] = [167, 139, 250];
    const draw = () => {
      ctx.clearRect(0, 0, SIZE, SIZE);
      const tilt = 0.42;
      const cosY = Math.cos(angle);
      const sinY = Math.sin(angle);
      const cosX = Math.cos(tilt);
      const sinX = Math.sin(tilt);
      for (let i = 0; i < pts.length; i++) {
        const [x0, y0, z0] = pts[i]!;
        // Rotate around Y, then tilt around X.
        const x1 = x0 * cosY + z0 * sinY;
        const z1 = -x0 * sinY + z0 * cosY;
        const y2 = y0 * cosX - z1 * sinX;
        const z2 = y0 * sinX + z1 * cosX;
        const depth = (z2 + 1) / 2; // 0 back → 1 front
        const sx = C + x1 * R;
        const sy = C + y2 * R;
        // Colour fixed in screen space: sweep by projected position.
        const t = Math.min(1, Math.max(0, (sx / SIZE) * 0.55 + (sy / SIZE) * 0.45));
        const rC = Math.round(cyan[0] + (violet[0] - cyan[0]) * t);
        const gC = Math.round(cyan[1] + (violet[1] - cyan[1]) * t);
        const bC = Math.round(cyan[2] + (violet[2] - cyan[2]) * t);
        const alpha = 0.12 + Math.pow(depth, 1.6) * 0.78;
        const radius = (0.7 + depth * 1.15) * jitter[i]!;
        ctx.fillStyle = `rgba(${rC},${gC},${bC},${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(sx, sy, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const loop = () => {
      speed += (targetSpeed - speed) * 0.06;
      angle += speed;
      if (visible) draw();
      raf = requestAnimationFrame(loop);
    };

    if (reduced) {
      draw();
    } else {
      raf = requestAnimationFrame(loop);
    }

    const onEnter = () => {
      targetSpeed = 0.011;
    };
    const onLeave = () => {
      targetSpeed = 0.0016;
    };
    canvas.addEventListener("pointerenter", onEnter);
    canvas.addEventListener("pointerleave", onLeave);

    const io = new IntersectionObserver(
      (entries) => {
        visible = entries[0]?.isIntersecting ?? true;
      },
      { threshold: 0.05 },
    );
    io.observe(canvas);

    return () => {
      cancelAnimationFrame(raf);
      canvas.removeEventListener("pointerenter", onEnter);
      canvas.removeEventListener("pointerleave", onLeave);
      io.disconnect();
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={className ?? "h-[148px] w-[148px] sm:h-[176px] sm:w-[176px]"}
      style={{ width: undefined }}
    />
  );
}
