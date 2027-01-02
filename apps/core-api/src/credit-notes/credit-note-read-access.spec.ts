import { describe, expect, it } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import {
  assertCreditNoteReadRole,
  assertCreditNoteWriteRole,
} from './credit-note-read-access.js';

function ctx(role: string | undefined): TenantContextService {
  return {
    getAuthenticatedUser: () => (role ? { role } : undefined),
  } as unknown as TenantContextService;
}

describe('assertCreditNoteReadRole role matrix', () => {
  it.each(['OWNER', 'ADMIN', 'SALES', 'ACCOUNTING'])('admits %s', (role) => {
    expect(() => assertCreditNoteReadRole(ctx(role))).not.toThrow();
  });

  it.each(['TECH', 'DEMO', 'UNKNOWN', undefined])(
    'refuses %s with 403',
    (role) => {
      expect(() => assertCreditNoteReadRole(ctx(role))).toThrow(
        ForbiddenException,
      );
    },
  );
});

describe('assertCreditNoteWriteRole role matrix (AUT-1352)', () => {
  it.each(['OWNER', 'ADMIN', 'ACCOUNTING'])('admits %s', (role) => {
    expect(() => assertCreditNoteWriteRole(ctx(role))).not.toThrow();
  });

  it.each(['SALES', 'TECH', 'DEMO', 'UNKNOWN', undefined])(
    'refuses %s with 403',
    (role) => {
      expect(() => assertCreditNoteWriteRole(ctx(role))).toThrow(
        ForbiddenException,
      );
    },
  );
});
