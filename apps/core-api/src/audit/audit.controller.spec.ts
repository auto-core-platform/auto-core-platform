import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { AuditController } from './audit.controller.js';
import { AuditService } from './audit.service.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { AuditActorType, AuditLogAction } from '@prisma/client';
import { QueryAuditLogsDto } from './dto/index.js';

describe('AuditController', () => {
  let controller: AuditController;
  let service: {
    findAll: Mock;
    findEntityTypes: Mock;
    getIntegrity: Mock;
    runIntegrityCheck: Mock;
  };
  let tenantContext: {
    getAuthenticatedUser: Mock;
  };

  const sampleResponse = {
    data: [
      {
        id: 'audit-1',
        tenantId: 'tenant-123',
        entityType: 'Customer',
        entityId: 'cust-1',
        action: AuditLogAction.UPDATE,
        actorUserId: 'user-1',
        actorName: 'Admin User',
        actorRole: 'ADMIN',
        actorType: AuditActorType.USER,
        requestId: 'req-123',
        source: 'API',
        ipAddress: '127.0.0.1',
        userAgent: 'Mozilla/5.0',
        before: { name: 'Old Name' },
        after: { name: 'New Name' },
        diff: { name: { before: 'Old Name', after: 'New Name' } },
        changedFields: ['name'],
        redactedFields: [],
        occurredAt: new Date('2026-08-14T10:00:00Z'),
      },
    ],
    meta: {
      total: 1,
      page: 1,
      limit: 20,
      totalPages: 1,
    },
  };

  beforeEach(async () => {
    service = {
      findAll: vi.fn().mockResolvedValue(sampleResponse),
      findEntityTypes: vi
        .fn()
        .mockResolvedValue({ data: ['Customer', 'Invoice'] }),
      getIntegrity: vi.fn().mockResolvedValue({ status: 'OK' }),
      runIntegrityCheck: vi.fn().mockResolvedValue({ status: 'OK' }),
    };
    tenantContext = {
      getAuthenticatedUser: vi.fn().mockReturnValue({ role: 'ADMIN' }),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuditController],
      providers: [
        { provide: AuditService, useValue: service },
        { provide: PermissionResolver, useValue: {} },
        { provide: TenantContextService, useValue: tenantContext },
      ],
    }).compile();

    controller = module.get<AuditController>(AuditController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('should return audit logs list from service', async () => {
    const query: QueryAuditLogsDto = { page: 1, limit: 20 };
    const result = await controller.findAll(query);

    expect(service.findAll).toHaveBeenCalledWith(query);
    expect(result).toEqual(sampleResponse);
  });

  // Catches a missing role check on GET /audit-logs: fails against a controller that reads without one.
  it('refuses a member outside OWNER/ADMIN with 403 before reading any log', () => {
    tenantContext.getAuthenticatedUser.mockReturnValue({ role: 'SALES' });

    expect(() => controller.findAll({ page: 1, limit: 20 })).toThrow(
      ForbiddenException,
    );
    expect(service.findAll).not.toHaveBeenCalled();
  });

  it('lists the audited entity types from the service', async () => {
    await expect(controller.findEntityTypes()).resolves.toEqual({
      data: ['Customer', 'Invoice'],
    });
  });

  it('refuses a member outside OWNER/ADMIN with 403 on the entity type list', () => {
    tenantContext.getAuthenticatedUser.mockReturnValue({ role: 'SALES' });

    expect(() => controller.findEntityTypes()).toThrow(ForbiddenException);
    expect(service.findEntityTypes).not.toHaveBeenCalled();
  });

  it('returns the stored integrity result and runs the check from the service', async () => {
    await expect(controller.getIntegrity()).resolves.toEqual({ status: 'OK' });
    await expect(controller.runIntegrityCheck()).resolves.toEqual({
      status: 'OK',
    });
    expect(service.getIntegrity).toHaveBeenCalledTimes(1);
    expect(service.runIntegrityCheck).toHaveBeenCalledTimes(1);
  });

  it('refuses a member outside OWNER/ADMIN with 403 on both integrity endpoints', () => {
    tenantContext.getAuthenticatedUser.mockReturnValue({ role: 'SALES' });

    expect(() => controller.getIntegrity()).toThrow(ForbiddenException);
    expect(() => controller.runIntegrityCheck()).toThrow(ForbiddenException);
    expect(service.getIntegrity).not.toHaveBeenCalled();
    expect(service.runIntegrityCheck).not.toHaveBeenCalled();
  });
});
