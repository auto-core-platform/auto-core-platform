/** The environment of every API test, unit (Vitest) and E2E (Jest). Values that are already set win. */
export function applyTestEnvDefaults(): void {
  // The tests call the jobs themselves. The real every-minute timers would run in the middle of a test and
  // change its rows, e.g. the register recovery that notes a late answer on an unsigned movement.
  if (!process.env.SCHEDULER_MODE?.trim()) {
    process.env.SCHEDULER_MODE = 'off';
  }

  if (
    !process.env.VEHICLE_MEDIA_BUCKET?.trim() &&
    !process.env.WORKSHOP_MEDIA_BUCKET?.trim()
  ) {
    process.env.WORKSHOP_MEDIA_BUCKET = 'test-workshop-media-bucket';
  }

  if (!process.env.IMPORT_UPLOAD_STORAGE?.trim()) {
    process.env.IMPORT_UPLOAD_STORAGE = 'local';
  }

  if (!process.env.TEST_JWT_SECRET?.trim()) {
    process.env.TEST_JWT_SECRET = 'acp-e2e-test-jwt-secret';
  }

  if (!process.env.SCOPE_CONTEXT_HMAC_SECRET?.trim()) {
    process.env.SCOPE_CONTEXT_HMAC_SECRET = 'acp-e2e-scope-context-hmac-secret';
  }

  if (!process.env.BANK_RECONCILIATION_IBAN_HMAC_SECRET?.trim()) {
    process.env.BANK_RECONCILIATION_IBAN_HMAC_SECRET =
      'acp-e2e-bank-reconciliation-iban-hmac-secret';
  }
}
