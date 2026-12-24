const EMULATOR_HOST_PATTERN = /_EMULATOR_HOST$/;

export function findEmulatorHostVariables(env: NodeJS.ProcessEnv): string[] {
  return Object.keys(env)
    .filter((name) => EMULATOR_HOST_PATTERN.test(name) && Boolean(env[name]))
    .sort();
}

/**
 * Any non-empty raw value counts (no trimming), exactly like the Admin SDK.
 * Emulator hosts disable token signature checks in the Firebase Admin SDK.
 * Refuse to start in production when any `*_EMULATOR_HOST` is set. Only the
 * variable names are reported, never their values.
 */
export function assertNoEmulatorHostsInProduction(
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (env.NODE_ENV !== 'production') {
    return;
  }
  const names = findEmulatorHostVariables(env);
  if (names.length > 0) {
    throw new Error(
      `Refusing to start with NODE_ENV=production: emulator host variables are set (${names.join(', ')}). Unset them.`,
    );
  }
}
