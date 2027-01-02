import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { UnauthorizedException, ForbiddenException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import {
  signSignatureDispatchTask,
  verifySignatureDispatchTask,
} from './signature-dispatch-task.js';
import { SignatureDispatchTaskGuard } from './signature-dispatch-task.guard.js';
import { REQUEST_ID, TENANT_ID } from './signature.spec.support.js';

const SECRET = 'worker-secret';
const claims = { signatureRequestId: REQUEST_ID, tenantId: TENANT_ID };

describe('signature dispatch task payload', () => {
  it('verifies a signed payload', () => {
    expect(
      verifySignatureDispatchTask(
        signSignatureDispatchTask(claims, SECRET),
        SECRET,
      ),
    ).toEqual(claims);
  });

  it('rejects a changed tenant, request, secret or shape', () => {
    const signed = signSignatureDispatchTask(claims, SECRET);
    expect(() =>
      verifySignatureDispatchTask({ ...signed, tenantId: 'other' }, SECRET),
    ).toThrow(UnauthorizedException);
    expect(() =>
      verifySignatureDispatchTask(
        { ...signed, signatureRequestId: 'other' },
        SECRET,
      ),
    ).toThrow(UnauthorizedException);
    expect(() => verifySignatureDispatchTask(signed, 'other')).toThrow(
      UnauthorizedException,
    );
    expect(() =>
      verifySignatureDispatchTask({ ...signed, extra: 1 }, SECRET),
    ).toThrow(UnauthorizedException);
    expect(() => verifySignatureDispatchTask(null, SECRET)).toThrow(
      UnauthorizedException,
    );
  });
});

describe('SignatureDispatchTaskGuard', () => {
  const tenantContext = { setTenantIdForWorker: vi.fn() };
  const guard = new SignatureDispatchTaskGuard(tenantContext as never);
  const previous = process.env.CLOUD_TASKS_WORKER_SECRET;

  beforeEach(() => {
    process.env.CLOUD_TASKS_WORKER_SECRET = SECRET;
    tenantContext.setTenantIdForWorker.mockClear();
  });
  afterAll(() => {
    process.env.CLOUD_TASKS_WORKER_SECRET = previous;
  });

  function context(input: {
    body: unknown;
    id: string;
    tenantHeader: string;
  }): ExecutionContext {
    return {
      switchToHttp: () => ({
        getRequest: () => ({
          body: input.body,
          params: { signatureRequestId: input.id },
          get: (name: string) =>
            name === 'x-tenant-id' ? input.tenantHeader : undefined,
        }),
      }),
    } as unknown as ExecutionContext;
  }

  it('binds the tenant from the signed payload', () => {
    const body = signSignatureDispatchTask(claims, SECRET);
    expect(
      guard.canActivate(
        context({ body, id: REQUEST_ID, tenantHeader: TENANT_ID }),
      ),
    ).toBe(true);
    expect(tenantContext.setTenantIdForWorker).toHaveBeenCalledWith(TENANT_ID);
  });

  it('rejects a route or tenant header that does not match the payload', () => {
    const body = signSignatureDispatchTask(claims, SECRET);
    expect(() =>
      guard.canActivate(
        context({ body, id: 'other', tenantHeader: TENANT_ID }),
      ),
    ).toThrow(ForbiddenException);
    expect(() =>
      guard.canActivate(
        context({ body, id: REQUEST_ID, tenantHeader: 'other' }),
      ),
    ).toThrow(ForbiddenException);
    expect(tenantContext.setTenantIdForWorker).not.toHaveBeenCalled();
  });
});
