export function startEnv(
  env: Record<string, string | undefined>,
): Record<string, string | undefined>;
export function readCacheLog(log: string): {
  loaded: number;
  accepted: number;
  ok: boolean;
};
