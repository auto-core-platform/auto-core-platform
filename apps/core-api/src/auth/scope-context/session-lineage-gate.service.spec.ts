import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { UnauthorizedException } from '@nestjs/common';
import type { EndedSessionLineageService } from './ended-session-lineage.service.js';
import {
  SESSION_LINEAGE_ACTIVE_TTL_MS,
  SessionLineageGate,
} from './session-lineage-gate.service.js';

describe('SessionLineageGate (AUT-2746)', () => {
  const lookup =
    jest.fn<EndedSessionLineageService['isLineageEndedForAuthentication']>();
  let gate: SessionLineageGate;
  let previousSecret: string | undefined;

  beforeEach(() => {
    previousSecret = process.env.SCOPE_CONTEXT_HMAC_SECRET;
    process.env.SCOPE_CONTEXT_HMAC_SECRET = 'aut-2746-gate-test-secret';
    lookup.mockReset();
    lookup.mockResolvedValue(false);
    gate = new SessionLineageGate({
      isLineageEndedForAuthentication: lookup,
    } as unknown as EndedSessionLineageService);
  });

  afterEach(() => {
    jest.useRealTimers();
    if (previousSecret === undefined) {
      delete process.env.SCOPE_CONTEXT_HMAC_SECRET;
    } else {
      process.env.SCOPE_CONTEXT_HMAC_SECRET = previousSecret;
    }
  });

  it('reads the database once and serves repeats from the cache', async () => {
    await gate.assertNotEnded('t1', 'u1', 100);
    await gate.assertNotEnded('t1', 'u1', 100);
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it('rejects an ended lineage', async () => {
    lookup.mockResolvedValue(true);
    await expect(gate.assertNotEnded('t1', 'u1', 100)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('rejects at once after a local logout, without a database read', async () => {
    await gate.assertNotEnded('t1', 'u1', 100);
    gate.markEnded([{ tenantId: 't1' }], 'u1', 100);
    await expect(gate.assertNotEnded('t1', 'u1', 100)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it('reads again after the active result expires', async () => {
    jest.useFakeTimers();
    await gate.assertNotEnded('t1', 'u1', 100);
    jest.advanceTimersByTime(SESSION_LINEAGE_ACTIVE_TTL_MS + 1);
    await gate.assertNotEnded('t1', 'u1', 100);
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it('keeps another sign-in of the same user active after a logout', async () => {
    gate.markEnded([{ tenantId: 't1' }], 'u1', 100);
    await expect(gate.assertNotEnded('t1', 'u1', 200)).resolves.toBeUndefined();
  });

  it('skips tokens without auth_time and an unconfigured secret', async () => {
    await gate.assertNotEnded('t1', 'u1', undefined);
    delete process.env.SCOPE_CONTEXT_HMAC_SECRET;
    await gate.assertNotEnded('t1', 'u1', 100);
    expect(lookup).not.toHaveBeenCalled();
  });
});
