/**
 * Deterministic allocation from metered evidence. This reports value/cost;
 * it does not take payments or claim revenue.
 */

export type MeteredTotal = { metric: string; quantity: number; unit: string };

export type Allocation = {
  metric: string;
  quantity: number;
  unit: string;
  rate: number;
  amount: number;
};

const RATES: Record<string, { rate: number; unit: string }> = {
  agent_call: { rate: 0.002, unit: "USD per call" },
  review: { rate: 0.01, unit: "USD per review" },
  artifact_delivery: { rate: 0.005, unit: "USD per delivery" },
  signal: { rate: 0.0001, unit: "USD per signal" },
};

export function allocate(totals: MeteredTotal[]): {
  lines: Allocation[];
  subtotal: number;
  unpriced: string[];
} {
  const lines: Allocation[] = [];
  const unpriced: string[] = [];
  let subtotal = 0;
  for (const item of totals) {
    const price = RATES[item.metric];
    if (!price) {
      unpriced.push(item.metric);
      continue;
    }
    const amount = Number((item.quantity * price.rate).toFixed(4));
    subtotal += amount;
    lines.push({ metric: item.metric, quantity: item.quantity, unit: price.unit, rate: price.rate, amount });
  }
  return { lines, subtotal: Number(subtotal.toFixed(4)), unpriced };
}

export function valueRatio(allocated: number, creditsSaved: number, risksCaught: number) {
  if (allocated <= 0) return null;
  // Credits saved are measured as avoided provider calls at $0.002 each;
  // risks caught are evidence events, not monetary claims.
  const saved = creditsSaved * 0.002;
  return Number(((saved + risksCaught * 0.01) / allocated).toFixed(2));
}
