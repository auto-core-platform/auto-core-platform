import { describe, expect, it, vi } from 'vitest';
import {
  ForbiddenException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AuditLogAction,
  CustomFieldEntity,
  CustomFieldType,
} from '@prisma/client';
import { MAX_CUSTOM_FIELDS_PER_ENTITY } from './custom-fields.constants.js';
import { CustomFieldsService } from './custom-fields.service.js';

describe('CustomFieldsService', () => {
  const tenantId = 'tenant-1';
  const userId = 'user-admin';

  function makeMocks(role: string = 'ADMIN') {
    const prisma = {
      tenant: {
        findFirst: vi.fn().mockResolvedValue({ custom_fields_enabled: true }),
      },
      customFieldDefinition: {
        findMany: vi.fn().mockResolvedValue([]),
        findFirst: vi.fn(),
        count: vi.fn().mockResolvedValue(0),
        aggregate: vi.fn().mockResolvedValue({ _max: { sort_order: null } }),
        create: vi.fn().mockImplementation(async ({ data }) => ({
          id: 'def-1',
          ...data,
          createdAt: new Date(),
          updatedAt: new Date(),
        })),
        update: vi.fn(),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      $transaction: vi.fn().mockImplementation(async (fn) => fn(prisma)),
    };

    const tenantContext = {
      getTenantId: vi.fn().mockResolvedValue(tenantId),
      getAuthenticatedUser: vi.fn().mockReturnValue({
        userId,
        email: 'admin@example.com',
        role,
      }),
    };

    const auditService = {
      recordTenantMutation: vi.fn().mockResolvedValue(undefined),
    };

    const service = new CustomFieldsService(
      prisma as never,
      tenantContext as never,
      auditService as never,
    );
    return { service, prisma, tenantContext, auditService };
  }

  it('rejects non-OWNER/ADMIN roles when creating a definition', async () => {
    const { service } = makeMocks('TECH');
    await expect(
      service.createDefinition({
        entity: CustomFieldEntity.CUSTOMER,
        label: 'Flottennummer',
        type: CustomFieldType.TEXT,
        purpose: 'Flottenabrechnung',
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('rejects creating a definition when entity limit (30) is reached', async () => {
    const { service, prisma } = makeMocks('ADMIN');
    prisma.customFieldDefinition.count.mockResolvedValue(
      MAX_CUSTOM_FIELDS_PER_ENTITY,
    );

    await expect(
      service.createDefinition({
        entity: CustomFieldEntity.CUSTOMER,
        label: 'Extra Feld',
        type: CustomFieldType.TEXT,
        purpose: 'Test',
      }),
    ).rejects.toThrow(UnprocessableEntityException);
  });

  it('blocks "Gesundheitszustand" and requires confirmation for warning keywords', async () => {
    const { service } = makeMocks('ADMIN');

    await expect(
      service.createDefinition({
        entity: CustomFieldEntity.CUSTOMER,
        label: 'Gesundheitszustand',
        type: CustomFieldType.TEXT,
        purpose: 'Test',
      }),
    ).rejects.toThrow(UnprocessableEntityException);

    await expect(
      service.createDefinition({
        entity: CustomFieldEntity.CUSTOMER,
        label: 'Allergie Hinweis',
        type: CustomFieldType.TEXT,
        purpose: 'Kaffee',
      }),
    ).rejects.toThrow(UnprocessableEntityException);

    const created = await service.createDefinition({
      entity: CustomFieldEntity.CUSTOMER,
      label: 'Allergie Hinweis',
      type: CustomFieldType.TEXT,
      purpose: 'Kaffee-Service',
      confirmNoArt9: true,
    });
    expect(created.key).toBe('allergie_hinweis');
  });

  it('numbers a derived key that an active or archived field already holds', async () => {
    const { service, prisma } = makeMocks('ADMIN');
    prisma.customFieldDefinition.findMany.mockResolvedValue([
      { key: 'reifen_winter' },
    ]);

    const created = await service.createDefinition({
      entity: CustomFieldEntity.VEHICLE,
      label: 'Reifen (Winter)',
      type: CustomFieldType.TEXT,
      purpose: 'Lager',
    });

    expect(created.key).toBe('reifen_winter_2');
    expect(prisma.customFieldDefinition.findMany).toHaveBeenCalledWith({
      where: { tenant_id: expect.any(String), entity: 'VEHICLE' },
      select: { key: true },
    });
  });

  it('records an audit entry when a definition is created or updated', async () => {
    const { service, prisma, auditService } = makeMocks('OWNER');

    const created = await service.createDefinition({
      entity: CustomFieldEntity.CUSTOMER,
      label: 'Flottennummer',
      type: CustomFieldType.TEXT,
      purpose: 'Flottenabrechnung',
    });

    expect(auditService.recordTenantMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'CustomFieldDefinition',
        entityId: created.id,
        action: AuditLogAction.CREATE,
        actorUserId: userId,
      }),
      prisma,
    );

    const existing = {
      ...created,
      archived: false,
      personal_data: true,
      retention_class: 'PARENT_OBJECT',
      options: null,
      sort_order: 0,
      print_on_invoice: false,
      version: 1,
    };
    const updatedRow = {
      ...existing,
      label: 'Flotten-Nr.',
      purpose: 'Neue Flottenabrechnung',
    };
    prisma.customFieldDefinition.findFirst.mockResolvedValueOnce(existing);
    prisma.customFieldDefinition.update.mockResolvedValueOnce(updatedRow);

    await service.updateDefinition(created.id, {
      version: 1,
      label: 'Flotten-Nr.',
      purpose: 'Neue Flottenabrechnung',
    });

    expect(auditService.recordTenantMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'CustomFieldDefinition',
        entityId: created.id,
        action: AuditLogAction.UPDATE,
        actorUserId: userId,
        diff: expect.objectContaining({
          changedFields: expect.arrayContaining(['label', 'purpose']),
          diff: expect.objectContaining({
            label: { before: 'Flottennummer', after: 'Flotten-Nr.' },
            purpose: {
              before: 'Flottenabrechnung',
              after: 'Neue Flottenabrechnung',
            },
          }),
        }),
      }),
      prisma,
    );
  });

  it('exports the field catalogue CSV with purpose and personal_data flag', async () => {
    const { service, prisma } = makeMocks('ADMIN');
    prisma.customFieldDefinition.findMany.mockResolvedValue([
      {
        entity: CustomFieldEntity.CUSTOMER,
        key: 'flottennummer',
        label: 'Flottennummer',
        type: CustomFieldType.TEXT,
        purpose: 'Flottenabrechnung',
        personal_data: true,
        retention_class: 'PARENT_OBJECT',
        archived: false,
      },
    ]);

    const csv = await service.exportCatalogueCsv();
    const lines = csv.split('\r\n');
    expect(lines[0]).toBe(
      'entity,key,label,type,purpose,personal_data,retention_class,archived',
    );
    expect(lines[1]).toBe(
      'CUSTOMER,flottennummer,Flottennummer,TEXT,Flottenabrechnung,true,PARENT_OBJECT,false',
    );
  });

  it('loads visibility definitions once and projects multiple rows in memory', async () => {
    const { service, prisma } = makeMocks('ADMIN');
    prisma.customFieldDefinition.findMany.mockResolvedValue([
      { key: 'flottennummer' },
    ]);

    const defs = await service.loadVisibilityDefs(CustomFieldEntity.CUSTOMER);
    expect(prisma.tenant.findFirst).toHaveBeenCalledTimes(1);
    expect(prisma.customFieldDefinition.findMany).toHaveBeenCalledTimes(1);

    expect(
      service.projectVisibleCustomFieldsWithDefs(
        { flottennummer: 'FL-1', archived_key: 'OLD' },
        defs,
      ),
    ).toEqual({ flottennummer: 'FL-1' });
    expect(
      service.projectVisibleCustomFieldsWithDefs(
        { flottennummer: 'FL-2' },
        defs,
      ),
    ).toEqual({ flottennummer: 'FL-2' });

    prisma.tenant.findFirst.mockResolvedValueOnce({
      custom_fields_enabled: false,
    });
    const disabledDefs = await service.loadVisibilityDefs(
      CustomFieldEntity.CUSTOMER,
    );
    expect(disabledDefs).toBeNull();
    expect(
      service.projectVisibleCustomFieldsWithDefs(
        { flottennummer: 'FL-1' },
        disabledDefs,
      ),
    ).toBeUndefined();
    expect(prisma.customFieldDefinition.findMany).toHaveBeenCalledTimes(1);
  });

  it('rejects creating a definition with an empty or whitespace-only purpose (422)', async () => {
    const { service } = makeMocks('ADMIN');
    await expect(
      service.createDefinition({
        entity: CustomFieldEntity.CUSTOMER,
        label: 'Stammkunde',
        type: CustomFieldType.TEXT,
        purpose: '   ',
      }),
    ).rejects.toThrow(UnprocessableEntityException);
  });

  it.each([
    'mail_stop',
    'mail_stop_origin',
    'mail_stop_at',
    'mail_stop_by',
    'mail_stop_removed_at',
    'mail_stop_removed_by',
    'mail_stop_removed_reason',
    'mail_stop_removed_consent_id',
    'privacy_objection',
    'privacy_objection_origin',
    'privacy_objection_at',
    'privacy_objection_by',
    'privacy_objection_removed_at',
    'privacy_objection_removed_by',
    'privacy_objection_removed_reason',
    'privacy_objection_removed_consent_id',
  ])('rejects creating a definition with the reserved key %s', async (key) => {
    const { service, prisma } = makeMocks('ADMIN');

    await expect(
      service.createDefinition({
        entity: CustomFieldEntity.CUSTOMER,
        key,
        label: 'Werbesperre',
        type: CustomFieldType.BOOLEAN,
        purpose: 'Test',
      }),
    ).rejects.toMatchObject({
      response: { code: 'CUSTOM_FIELD_KEY_RESERVED' },
    });
    expect(prisma.customFieldDefinition.create).not.toHaveBeenCalled();
  });

  it('rejects a reserved key derived from the label', async () => {
    const { service } = makeMocks('ADMIN');

    await expect(
      service.createDefinition({
        entity: CustomFieldEntity.CUSTOMER,
        label: 'Mail Stop',
        type: CustomFieldType.BOOLEAN,
        purpose: 'Test',
      }),
    ).rejects.toMatchObject({
      response: { code: 'CUSTOM_FIELD_KEY_RESERVED' },
    });
  });

  it('reports existing definitions that use a reserved key', async () => {
    const { service, prisma } = makeMocks('ADMIN');
    prisma.customFieldDefinition.findMany.mockResolvedValue([
      { key: 'mail_stop' },
      { key: 'flottennummer' },
    ]);

    await expect(service.listDefinitions()).resolves.toEqual([
      { key: 'mail_stop', reserved_key: true },
      { key: 'flottennummer', reserved_key: false },
    ]);
  });

  it('never rewrites stored values under a reserved key when a SELECT option is replaced', async () => {
    const { service, prisma } = makeMocks('ADMIN');
    const customer = {
      count: vi.fn().mockResolvedValue(1),
      findMany: vi.fn().mockResolvedValue([{ id: 'c-1' }]),
      updateMany: vi.fn(),
    };
    Object.assign(prisma, { customer });
    const existing = {
      id: 'def-1',
      tenant_id: tenantId,
      entity: CustomFieldEntity.CUSTOMER,
      key: 'mail_stop_removed_reason',
      label: 'Grund',
      type: CustomFieldType.SELECT,
      options: ['Alt', 'Neu'],
      retired_options: null,
      archived: false,
      version: 1,
    };
    prisma.customFieldDefinition.findFirst.mockResolvedValue(existing);
    prisma.customFieldDefinition.update.mockResolvedValue({
      ...existing,
      options: ['Neu'],
    });

    await service.updateDefinition('def-1', {
      version: 1,
      options: ['Neu'],
      option_replacements: [{ from: 'Alt', to: 'Neu' }],
    });

    expect(customer.findMany).not.toHaveBeenCalled();
    expect(customer.updateMany).not.toHaveBeenCalled();
  });

  describe('version check (AUT-4281)', () => {
    const existing = {
      id: 'def-1',
      tenant_id: tenantId,
      entity: CustomFieldEntity.CUSTOMER,
      key: 'flotte',
      label: 'Flotte',
      type: CustomFieldType.TEXT,
      options: null,
      retired_options: null,
      archived: false,
      print_on_invoice: false,
      version: 4,
    };

    it.each([
      ['an older version is read', 3, 1],
      ['another change wins after the read', 4, 0],
    ])(
      'answers 409 when %s and writes nothing',
      async (_name, version, count) => {
        const { service, prisma, auditService } = makeMocks();
        prisma.customFieldDefinition.findFirst.mockResolvedValue(existing);
        prisma.customFieldDefinition.updateMany.mockResolvedValue({ count });

        await expect(
          service.updateDefinition('def-1', { version, label: 'Neu' }),
        ).rejects.toMatchObject({
          status: 409,
          response: { code: 'CUSTOM_FIELD_VERSION_CONFLICT' },
        });
        expect(prisma.customFieldDefinition.update).not.toHaveBeenCalled();
        expect(auditService.recordTenantMutation).not.toHaveBeenCalled();
      },
    );

    it('takes the next version with the row lock before the change', async () => {
      const { service, prisma } = makeMocks();
      prisma.customFieldDefinition.findFirst.mockResolvedValue(existing);
      prisma.customFieldDefinition.update.mockResolvedValue({
        ...existing,
        label: 'Neu',
        version: 5,
      });

      await service.updateDefinition('def-1', { version: 4, label: 'Neu' });

      expect(prisma.customFieldDefinition.updateMany).toHaveBeenCalledWith({
        where: { id: 'def-1', tenant_id: tenantId, version: 4 },
        data: { version: { increment: 1 } },
      });
    });
  });

  describe('reorderDefinitions', () => {
    const ids = [
      '11111111-1111-4111-8111-111111111111',
      '22222222-2222-4222-8222-222222222222',
      '33333333-3333-4333-8333-333333333333',
    ];

    it('sets sort_order 0..n-1 for the complete list and audits once', async () => {
      const { service, prisma, auditService } = makeMocks('ADMIN');
      prisma.customFieldDefinition.findMany.mockResolvedValue(
        ids.map((id) => ({ id })),
      );
      const reversed = [...ids].reverse();

      await service.reorderDefinitions({
        entity: CustomFieldEntity.CUSTOMER,
        orderedIds: reversed,
      });

      expect(prisma.customFieldDefinition.findMany).toHaveBeenCalledWith({
        where: { tenant_id: tenantId, entity: CustomFieldEntity.CUSTOMER },
        select: { id: true },
      });
      expect(prisma.customFieldDefinition.updateMany.mock.calls).toEqual(
        reversed.map((id, index) => [
          {
            where: {
              id,
              tenant_id: tenantId,
              entity: CustomFieldEntity.CUSTOMER,
            },
            data: { sort_order: index },
          },
        ]),
      );
      expect(auditService.recordTenantMutation).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['incomplete list', [ids[0], ids[1]]],
      ['unknown id', [ids[0], ids[1], '44444444-4444-4444-8444-444444444444']],
      ['duplicate ids', [ids[0], ids[0], ids[1]]],
    ])('rejects %s with 422 and writes nothing', async (_name, orderedIds) => {
      const { service, prisma, auditService } = makeMocks('ADMIN');
      prisma.customFieldDefinition.findMany.mockResolvedValue(
        ids.map((id) => ({ id })),
      );

      await expect(
        service.reorderDefinitions({
          entity: CustomFieldEntity.CUSTOMER,
          orderedIds,
        }),
      ).rejects.toMatchObject({
        response: { code: 'CUSTOM_FIELD_REORDER_INVALID' },
      });
      expect(prisma.customFieldDefinition.updateMany).not.toHaveBeenCalled();
      expect(auditService.recordTenantMutation).not.toHaveBeenCalled();
    });

    it.each(['SALES', 'TECH'])('rejects role %s with 403', async (role) => {
      const { service } = makeMocks(role);
      await expect(
        service.reorderDefinitions({
          entity: CustomFieldEntity.CUSTOMER,
          orderedIds: ids,
        }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  it('WHEN values of a workshop order are written THEN the order is locked and read (AUT-4280)', async () => {
    const { service, prisma } = makeMocks();
    const tx = {
      workshopOrder: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findFirst: vi.fn().mockResolvedValue({ custom_fields: { a: 'x' } }),
      },
      customFieldDefinition: prisma.customFieldDefinition,
    };
    prisma.customFieldDefinition.findMany.mockResolvedValue([
      { key: 'a', type: CustomFieldType.TEXT, options: null, archived: false },
      { key: 'b', type: CustomFieldType.TEXT, options: null, archived: false },
    ]);

    await expect(
      service.prepareEntityCustomFieldsWriteInTx(
        tx as never,
        CustomFieldEntity.WORKSHOP_ORDER,
        'order-1',
        { b: 'y' },
      ),
    ).resolves.toEqual({ a: 'x', b: 'y' });
    expect(tx.workshopOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'order-1', tenant_id: tenantId },
      }),
    );
  });
});
