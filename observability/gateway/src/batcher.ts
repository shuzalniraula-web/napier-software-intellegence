import type { SpanRow } from "./otlp";

/**
 * In-memory span batcher: flushes every `flushMs` or `batchMaxSize` spans,
 * whichever comes first. Sink calls are serialized so ClickHouse inserts
 * stay ordered; `close()` flushes everything pending (SIGTERM path).
 * Overflow beyond `maxBuffered` is refused (push returns false) rather
 * than growing memory without bound.
 */
export class SpanBatcher {
  private buffer: SpanRow[] = [];
  private timer: NodeJS.Timeout | null = null;
  private chain: Promise<void> = Promise.resolve();
  dropped = 0;

  constructor(
    private readonly sink: (rows: SpanRow[]) => Promise<void>,
    private readonly opts: { maxSize: number; flushMs: number; maxBuffered: number },
  ) {}

  push(rows: SpanRow[]): boolean {
    if (!rows.length) return true;
    if (this.buffer.length + rows.length > this.opts.maxBuffered) {
      this.dropped += rows.length;
      return false;
    }
    this.buffer.push(...rows);
    if (this.buffer.length >= this.opts.maxSize) {
      void this.flush();
    } else {
      this.armTimer();
    }
    return true;
  }

  private armTimer() {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, this.opts.flushMs);
    this.timer.unref?.();
  }

  flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.buffer.length) return this.chain;
    const batch = this.buffer;
    this.buffer = [];
    this.chain = this.chain.then(async () => {
      try {
        await this.sink(batch);
      } catch (cause) {
        // Counts and the error class only — never span contents.
        console.error(
          JSON.stringify({
            event: "otel.flush_failed",
            spans: batch.length,
            error: cause instanceof Error ? cause.message : "unknown",
          }),
        );
      }
    });
    return this.chain;
  }

  async close(): Promise<void> {
    await this.flush();
    await this.chain;
  }
}
