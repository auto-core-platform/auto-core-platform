const RATE_WINDOW_MS = 60_000;

export type RateWindowDecision = {
  allowed: boolean;
  retryAfterSeconds: number;
};

/** Each step is one conditional write, so concurrent requests cannot overspend the budget. */
export type RateWindowStore = {
  /** Count one request in the running window. True when the window runs and has budget left. */
  countInWindow(now: Date, budget: number): Promise<boolean>;
  /** Open a new window with this request. True when no window runs any more. */
  openWindow(now: Date, expiresAt: Date): Promise<boolean>;
  /** When the running window ends. */
  windowEnd(): Promise<Date | null>;
};

/**
 * Fixed one-minute window (ADR-0026 scheme): count in the running window, else open a new one, else deny with
 * the time left. A conservative denial at a window boundary is acceptable.
 */
export async function consumeRateWindow(
  store: RateWindowStore,
  budget: number,
  now: Date,
): Promise<RateWindowDecision> {
  if (
    (await store.countInWindow(now, budget)) ||
    (await store.openWindow(now, new Date(now.getTime() + RATE_WINDOW_MS)))
  ) {
    return { allowed: true, retryAfterSeconds: 0 };
  }
  const resetAt =
    (await store.windowEnd()) ?? new Date(now.getTime() + RATE_WINDOW_MS);
  return {
    allowed: false,
    retryAfterSeconds: Math.max(
      1,
      Math.ceil((resetAt.getTime() - now.getTime()) / 1000),
    ),
  };
}
