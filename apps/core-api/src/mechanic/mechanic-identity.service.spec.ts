import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { MechanicIdentityService } from './mechanic-identity.service.js';
import {
  MECHANIC_ID,
  TENANT_ID,
  mockPrisma,
  mockTenantContext,
} from './mechanic.spec.support.js';

describe('MechanicIdentityService', () => {
  let service: MechanicIdentityService;

  beforeEach(() => {
    vi.resetAllMocks();
    service = new MechanicIdentityService(mockPrisma, mockTenantContext);
    (mockTenantContext.getAuthenticatedUser as Mock).mockReturnValue({
      userId: 'user-1',
      email: 'tech@workshop.at',
      tenantId: TENANT_ID,
      role: 'TECH',
    });
    (mockTenantContext.getTenantId as Mock).mockResolvedValue(TENANT_ID);
  });

  // ─── resolveMechanic ────────────────────────────────────────────────────

  describe('resolveMechanic()', () => {
    it('throws ForbiddenException when there is no authenticated user', async () => {
      (mockTenantContext.getAuthenticatedUser as Mock).mockReturnValue(
        undefined,
      );

      await expect(service.resolveMechanic()).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('throws NotFoundException when no linked MECHANIC employee is found', async () => {
      (mockPrisma.employee.findFirst as Mock).mockResolvedValue(null);

      await expect(service.resolveMechanic()).rejects.toThrow(
        NotFoundException,
      );
    });

    it('returns the employee id when user is TECH and employee is linked', async () => {
      (mockPrisma.employee.findFirst as Mock).mockResolvedValue({
        id: MECHANIC_ID,
      });

      await expect(service.resolveMechanic()).resolves.toBe(MECHANIC_ID);
    });

    it('queries employee by session userId (firebaseUid), tenant_id, MECHANIC role, and is_active', async () => {
      (mockPrisma.employee.findFirst as Mock).mockResolvedValue({
        id: MECHANIC_ID,
      });

      await service.resolveMechanic();

      expect(mockPrisma.employee.findFirst).toHaveBeenCalledWith({
        where: {
          tenant_id: TENANT_ID,
          role: 'MECHANIC',
          is_active: true,
          user: {
            OR: [{ firebaseUid: 'user-1' }, { email: 'tech@workshop.at' }],
          },
        },
        select: { id: true },
      });
    });
  });
});
