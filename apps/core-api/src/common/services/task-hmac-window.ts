export const DEFAULT_TASK_HMAC_TTL_SECONDS = 3600;
export const MAX_TASK_HMAC_CLOCK_SKEW_SECONDS = 60;

export type TaskHmacWindow = {
  iat: number;
  exp: number;
};

/** Issues an `iat`/`exp` validity window (Unix seconds) for a signed Cloud Tasks payload. */
export function issueTaskHmacWindow(
  nowMs: number = Date.now(),
  ttlSeconds: number = DEFAULT_TASK_HMAC_TTL_SECONDS,
): TaskHmacWindow {
  const iat = Math.floor(nowMs / 1000);
  return { iat, exp: iat + ttlSeconds };
}

/** Planned start of a task: its window begins there, so a late retry keeps the full lifetime. */
export function taskDispatchMs(
  delaySeconds: number | undefined,
  nowMs: number = Date.now(),
): number {
  return nowMs + Math.max(0, delaySeconds ?? 0) * 1000;
}

/** Validates an `iat`/`exp` window (Unix seconds) with bounded clock skew. */
export function isValidTaskHmacWindow(
  iat: unknown,
  exp: unknown,
  nowMs: number = Date.now(),
): boolean {
  if (
    typeof iat !== 'number' ||
    typeof exp !== 'number' ||
    !Number.isInteger(iat) ||
    !Number.isInteger(exp) ||
    exp <= iat
  ) {
    return false;
  }
  const nowSec = Math.floor(nowMs / 1000);
  return (
    iat <= nowSec + MAX_TASK_HMAC_CLOCK_SKEW_SECONDS &&
    exp >= nowSec - MAX_TASK_HMAC_CLOCK_SKEW_SECONDS
  );
}
