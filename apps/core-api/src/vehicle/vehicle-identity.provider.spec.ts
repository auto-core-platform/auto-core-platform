import { afterEach, describe, expect, it } from 'vitest';
import { SandboxVehicleIdentityProvider } from './vehicle-identity.provider.js';

describe('SandboxVehicleIdentityProvider availability', () => {
  const previous = { ...process.env };
  afterEach(() => {
    process.env = { ...previous };
  });

  it.each([
    ['production', 'true', false],
    ['development', 'true', true],
    ['test', 'true', true],
    ['development', 'false', false],
    ['development', undefined, false],
    ['test', undefined, false],
  ])('in %s with switch %s is available: %s', (env, enabled, available) => {
    process.env.NODE_ENV = env;
    delete process.env.VEHICLE_IDENTITY_SANDBOX_ENABLED;
    if (enabled) process.env.VEHICLE_IDENTITY_SANDBOX_ENABLED = enabled;

    expect(new SandboxVehicleIdentityProvider().isAvailable()).toBe(available);
  });
});
