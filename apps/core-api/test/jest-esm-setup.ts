// Loaded before every test file. Jest runs CommonJS packages before the ES modules of the same import graph
// (Node does not), so the CommonJS package @nestjs/throttler fails with "Cannot require() ES Module ... in a
// cycle" unless the two Nest packages it requires are already loaded.
import '@nestjs/common';
import '@nestjs/core';
import { jest } from '@jest/globals';
import { registerVehicleMediaPurgeStorage } from '../src/vehicle-stock/vehicle-media/vehicle-media-purge.registry.js';
import { e2eVehicleMediaPurgeStorage } from './support/e2e-vehicle-media-purge-storage.js';

Object.assign(globalThis, { jest });

// CI only: one retry per failing test so a single timing flake does not turn main red.
// Retried tests are logged by jest-circus (errorOnDeprecated off); local runs stay strict.
if (process.env.CI === 'true') {
  jest.retryTimes(1, { logErrorsBeforeRetry: true });
}

registerVehicleMediaPurgeStorage(e2eVehicleMediaPurgeStorage);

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

const runsImportWorkerE2e = process.argv.some((arg) =>
  arg.includes('import-background-worker.e2e-spec'),
);
if (runsImportWorkerE2e && !process.env.IMPORT_WORKER_BATCH_SIZE?.trim()) {
  process.env.IMPORT_WORKER_BATCH_SIZE = '2';
}
