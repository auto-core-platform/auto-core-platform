// Loaded before every E2E spec. The unit specs run in Vitest with test/vitest-setup.ts.
// Jest runs CommonJS packages before the ES modules of the same import graph (Node does not), so the CommonJS
// package @nestjs/throttler fails with "Cannot require() ES Module ... in a cycle" unless the two Nest packages
// it requires are already loaded.
import '@nestjs/common';
import '@nestjs/core';
import { afterAll, beforeAll, expect, jest } from '@jest/globals';
import { registerVehicleMediaPurgeStorage } from '../src/vehicle-stock/vehicle-media/vehicle-media-purge.registry.js';
import {
  dropMemberRoleMirror,
  installMemberRoleMirror,
} from './support/e2e-member-role-mirror.js';
import { e2eVehicleMediaPurgeStorage } from './support/e2e-vehicle-media-purge-storage.js';
import { applyTestEnvDefaults } from './support/test-env-defaults.js';

Object.assign(globalThis, { jest });

// CI only: one retry per failing test so a single timing flake does not turn main red.
// Retried tests are logged by jest-circus (errorOnDeprecated off); local runs stay strict.
if (process.env.CI === 'true') {
  jest.retryTimes(1, { logErrorsBeforeRetry: true });
}

registerVehicleMediaPurgeStorage(e2eVehicleMediaPurgeStorage);

// Specs that write `tenant_members.role` directly get the matching role assignments and flags (AUT-869).
if (expect.getState().testPath?.endsWith('.e2e-spec.ts')) {
  beforeAll(installMemberRoleMirror);
  // The database outlives the spec, e.g. as the seeded database of the full-stack run: leave no trigger behind.
  afterAll(dropMemberRoleMirror);
}

applyTestEnvDefaults();

const runsImportWorkerE2e = process.argv.some((arg) =>
  arg.includes('import-background-worker.e2e-spec'),
);
if (runsImportWorkerE2e && !process.env.IMPORT_WORKER_BATCH_SIZE?.trim()) {
  process.env.IMPORT_WORKER_BATCH_SIZE = '2';
}
