import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { MechanicIdentityService } from './mechanic-identity.service.js';
import {
  MECHANIC_ID,
  TENANT_ID,
  mockPrisma,
  mockTenantContext,
} from './mechanic.spec.support.js';

describe('MechanicIdentityService', () => {
  let service: MechanicIdentityService;
  const findMembership = jest.fn();

  beforeEach(() => {
    jest.resetAllMocks();
    findMembership.mockResolvedValue({
      role: 'TECH',
      demo_access_expires_at: null,
    });
    service = new MechanicIdentityService(
      mockPrisma,
      mockTenantContext,
      new PermissionResolver({
        tenantMember: { findFirst: findMembership },
      } as never),
    );
    (mockTenantContext.getAuthenticatedUser as jest.Mock).mockReturnValue({
      userId: 'user-1',
      email: 'tech@workshop.at',
      tenantId: TENANT_ID,
      role: 'TECH',
    });
    (mockTenantContext.getTenantId as jest.Mock).mockResolvedValue(TENANT_ID);
  });

  // ─── resolveMechanic ────────────────────────────────────────────────────

  describe('resolveMechanic()', () => {
    it('denies mechanic access when the current membership has lost the tablet permission', async () => {
      (mockPrisma.employee.findFirst as jest.Mock).mockResolvedValue({
        id: MECHANIC_ID,
      });
      findMembership.mockResolvedValue({
        role: 'SALES',
        demo_access_expires_at: null,
      });

      await expect(
        service.resolveMechanic('mechanic.task.read'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('throws ForbiddenException when authenticated user is not TECH', async () => {
      findMembership.mockResolvedValue({
        role: 'SALES',
        demo_access_expires_at: null,
      });
      (mockTenantContext.getAuthenticatedUser as jest.Mock).mockReturnValue({
        userId: 'firebase-uid-1',
        email: 'advisor@workshop.at',
        tenantId: TENANT_ID,
        role: 'SALES',
      });

      await expect(
        service.resolveMechanic('mechanic.task.read'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('throws ForbiddenException when there is no authenticated user', async () => {
      (mockTenantContext.getAuthenticatedUser as jest.Mock).mockReturnValue(
        undefined,
      );

      await expect(
        service.resolveMechanic('mechanic.task.read'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('throws ForbiddenException when no linked MECHANIC employee is found', async () => {
      (mockPrisma.employee.findFirst as jest.Mock).mockResolvedValue(null);

      await expect(
        service.resolveMechanic('mechanic.task.read'),
      ).rejects.toThrow(NotFoundException);
    });

    it('returns the employee id when user is TECH and employee is linked', async () => {
      (mockPrisma.employee.findFirst as jest.Mock).mockResolvedValue({
        id: MECHANIC_ID,
      });

      await expect(service.resolveMechanic('mechanic.task.read')).resolves.toBe(
        MECHANIC_ID,
      );
    });

    it('queries employee by session userId (firebaseUid), tenant_id, MECHANIC role, and is_active', async () => {
      (mockPrisma.employee.findFirst as jest.Mock).mockResolvedValue({
        id: MECHANIC_ID,
      });

      await service.resolveMechanic('mechanic.task.read');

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
