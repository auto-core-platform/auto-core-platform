// Loaded before every unit spec. The E2E specs run in Jest with test/jest-esm-setup.ts.
import { registerVehicleMediaPurgeStorage } from '../src/vehicle-stock/vehicle-media/vehicle-media-purge.registry.js';
import { e2eVehicleMediaPurgeStorage } from './support/e2e-vehicle-media-purge-storage.js';
import { applyTestEnvDefaults } from './support/test-env-defaults.js';

registerVehicleMediaPurgeStorage(e2eVehicleMediaPurgeStorage);

// Each file gets its own modules, but all files of a worker share process.env: put it back to the state at the start of the worker.
const START_ENV = Symbol.for('acp.vitest.start-env');
const worker = process as unknown as Record<symbol, NodeJS.ProcessEnv>;
const startEnv = (worker[START_ENV] ??= { ...process.env });
for (const name of Object.keys(process.env)) {
  if (!(name in startEnv)) delete process.env[name];
}
Object.assign(process.env, startEnv);

applyTestEnvDefaults();
