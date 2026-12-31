import {
  PADDLE_CLIENT_TOKEN,
  PADDLE_ENVIRONMENT,
} from "@/lib/paddle-config.generated";

/**
 * Paddle Checkout (overlay) wiring for /membership.
 *
 * Sandbox catalog created by scripts/paddle/seed-catalog.mjs:
 *   Max    monthly pri_01mb65zyvdy92wwrsxs8janhv8  ($10.00, 7-day free trial)
 *          annual  pri_01mb65zz4dpazyr7b3qzd5zwp5  ($108, -10%)
 *   Team   monthly pri_01mb65zztmy6jbq5d1732nxcee  ($250.00, 7-day free trial)
 *          annual  pri_01mb66003w2121hetmqjvxq9a1  ($2,700, -10%)
 *   Golden one-time pri_01mb6601j5k70cmrntzryq7dkc ($44.99, first 50)
 *
 * The page buttons open the monthly/one-time prices; annual price IDs are
 * ready for a future billing-period toggle. Environment is sandbox until
 * live keys/prices replace the generated config (see gen-config.mjs).
 */

export type PaddleTier = "outcome" | "ultra" | "golden";

export const PADDLE_PRICE_IDS: Record<PaddleTier, string> = {
  outcome: "pri_01mb65zyvdy92wwrsxs8janhv8",
  ultra: "pri_01mb65zztmy6jbq5d1732nxcee",
  golden: "pri_01mb6601j5k70cmrntzryq7dkc",
};

export const PADDLE_ANNUAL_PRICE_IDS: Partial<Record<PaddleTier, string>> = {
  outcome: "pri_01mb65zz4dpazyr7b3qzd5zwp5",
  ultra: "pri_01mb66003w2121hetmqjvxq9a1",
};

type PaddleEventData = { name?: string; data?: unknown };

type PaddleGlobal = {
  Environment: { set: (env: string) => void };
  Initialize: (opts: {
    token: string;
    eventCallback?: (event: PaddleEventData) => void;
  }) => void;
  Checkout: {
    open: (opts: { items: Array<{ priceId: string; quantity: number }> }) => void;
  };
};

declare global {
  interface Window {
    Paddle?: PaddleGlobal;
  }
}

let paddlePromise: Promise<PaddleGlobal> | null = null;
let initialized = false;

type ActiveHandlers = {
  tier: PaddleTier;
  onCompleted: () => void;
  onClosed?: () => void;
  completed: boolean;
};
let active: ActiveHandlers | null = null;

function loadPaddleScript(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (window.Paddle) {
      resolve();
      return;
    }
    const script = document.createElement("script");
    script.src = "https://cdn.paddle.com/paddle/v2/paddle.js";
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Could not load Paddle Checkout."));
    document.head.appendChild(script);
  });
}

/**
 * Open the Paddle overlay checkout for a tier.
 * `onCompleted` fires once when checkout finishes successfully;
 * `onClosed` fires when the overlay closes before completion.
 */
export async function openPaddleCheckout(
  tier: PaddleTier,
  handlers: { onCompleted: () => void; onClosed?: () => void },
): Promise<void> {
  paddlePromise ??= loadPaddleScript();
  await paddlePromise;
  const paddle = window.Paddle;
  if (!paddle) throw new Error("Paddle Checkout failed to load.");

  // Paddle.Initialize registers the event callback once; route events to the
  // currently-open checkout through this mutable ref.
  active = { tier, onCompleted: handlers.onCompleted, onClosed: handlers.onClosed, completed: false };
  if (!initialized) {
    paddle.Environment.set(PADDLE_ENVIRONMENT);
    paddle.Initialize({
      token: PADDLE_CLIENT_TOKEN,
      eventCallback: (event) => {
        if (!active) return;
        if (event?.name === "checkout.completed" && !active.completed) {
          active.completed = true;
          active.onCompleted();
        } else if (event?.name === "checkout.closed" && !active.completed) {
          active.onClosed?.();
        }
      },
    });
    initialized = true;
  }

  paddle.Checkout.open({
    items: [{ priceId: PADDLE_PRICE_IDS[tier], quantity: 1 }],
  });
}
