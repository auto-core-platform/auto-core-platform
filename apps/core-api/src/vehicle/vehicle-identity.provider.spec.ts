import { SandboxVehicleIdentityProvider } from './vehicle-identity.provider.js';

describe('SandboxVehicleIdentityProvider availability', () => {
  const previous = process.env.NODE_ENV;
  afterEach(() => {
    process.env.NODE_ENV = previous;
  });

  it.each([
    ['production', false],
    ['development', true],
    ['test', true],
  ])('in %s is available: %s', (env, available) => {
    process.env.NODE_ENV = env;
    expect(new SandboxVehicleIdentityProvider().isAvailable()).toBe(available);
  });
});
