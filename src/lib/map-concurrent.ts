/**
 * Bounded-concurrency map with order preserved.
 *
 * Unbounded Promise.all fan-outs against the GitHub API trigger secondary
 * rate limits whose retries sleep for seconds per call — a parallel route
 * can end up slower (and flakier) than its sequential ancestor. A small
 * worker pool keeps the speedup without the burst: at most `limit`
 * invocations in flight, results in input order.
 */
export async function mapConcurrent<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const out: R[] = new Array(items.length) as R[];
  if (items.length === 0) return out;
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const i = next;
      next += 1;
      if (i >= items.length) return;
      out[i] = await fn(items[i] as T, i);
    }
  });
  await Promise.all(workers);
  return out;
}
