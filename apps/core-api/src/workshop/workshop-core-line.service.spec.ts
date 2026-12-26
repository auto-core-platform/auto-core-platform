import { jest } from '@jest/globals';
import {
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  InvoiceLineKind,
  LegalEntityCountry,
  Prisma,
  WorkshopOrderStatus,
} from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { SiteContextService } from '../common/services/site-context.service.js';
import { asFake } from '../invoices/invoice-fixtures.spec.support.js';
import {
  manualCoreLine,
  WorkshopCoreLineService,
} from './workshop-core-line.service.js';

const d = (value: string | number) => new Prisma.Decimal(value);

const at = (enabled = false) => ({
  country_iso: LegalEntityCountry.AT,
  at_core_value_taxation: enabled,
});
const de = {
  country_iso: LegalEntityCountry.DE,
  at_core_value_taxation: false,
};

const parent = {
  id: 'part-1',
  workshop_task_id: 'task-1',
  item_no: 'ALT-1',
  quantity: d(1),
  tax_rate: d(20),
  tax_reason: null,
  cost_bearer: null,
  line_kind: InvoiceLineKind.PART_EXCHANGE,
  catalog_item: { core_charge_net: d('50.00') },
};

const code = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return (error as UnprocessableEntityException).getResponse();
  }
  return null;
};

describe('AUT-644 manualCoreLine', () => {
  const coreValue = { kind: 'CORE_VALUE_AT' as const, amountNet: 30 };

  it('refuses the AT core value line while the setting is off', () => {
    expect(code(() => manualCoreLine(at(false), parent, coreValue))).toEqual(
      expect.objectContaining({ code: 'CORE_VALUE_AT_NOT_ENABLED' }),
    );
    expect(code(() => manualCoreLine(de, parent, coreValue))).toEqual(
      expect.objectContaining({ code: 'CORE_VALUE_AT_NOT_ENABLED' }),
    );
  });

  it('takes only the entered value when the setting is on', () => {
    expect(manualCoreLine(at(true), parent, coreValue)).toMatchObject({
      kind: InvoiceLineKind.CORE_VALUE_AT,
      description: 'Wert Altteil (Tausch)',
    });
    expect(
      code(() => manualCoreLine(at(true), parent, { kind: 'CORE_VALUE_AT' })),
    ).toEqual(expect.objectContaining({ code: 'CORE_AMOUNT_REQUIRED' }));
  });

  it('AT battery deposit is voluntary and has no preset amount', () => {
    expect(
      code(() => manualCoreLine(at(), parent, { kind: 'BATTERY_DEPOSIT' })),
    ).toEqual(expect.objectContaining({ code: 'CORE_AMOUNT_REQUIRED' }));
  });

  it('DE battery deposit defaults to 7.50 gross', () => {
    const line = manualCoreLine(de, parent, { kind: 'BATTERY_DEPOSIT' });

    expect(line.unitPrice.toFixed(2)).toBe('6.30');
  });
});

describe('AUT-644 WorkshopCoreLineService access', () => {
  const build = (role: string, task: object | null) => {
    const findTask = jest.fn<() => Promise<object | null>>(async () => task);
    const tx = { workshopTask: { findFirst: findTask } };
    const prisma = {
      $transaction: async (run: (client: unknown) => unknown) => run(tx),
    };
    const service = new WorkshopCoreLineService(
      asFake<PrismaService>(prisma as never),
      asFake<TenantContextService>({
        getTenantId: async () => 'tenant-1',
        getAuthenticatedUser: () => ({ role }),
      } as never),
      asFake<SiteContextService>({ getSiteId: async () => 'site-1' }),
    );
    return { service, findTask };
  };
  const methods = {
    addCoreLine: (service: WorkshopCoreLineService) =>
      service.addCoreLine('order-1', 'task-1', 'part-1', {
        kind: 'CORE_CHARGE',
      }),
    setCoreValue: (service: WorkshopCoreLineService) =>
      service.setCoreValue('order-1', 'task-1', 'part-1', {
        coreValueNet: 80,
      }),
  };
  const add = methods.addCoreLine;

  it.each(Object.entries(methods))(
    '%s refuses a technician',
    async (_name, run) => {
      const { service, findTask } = build('TECH', null);

      await expect(run(service)).rejects.toThrow(ForbiddenException);
      expect(findTask).not.toHaveBeenCalled();
    },
  );

  it('looks the task up by tenant, order and site and hides a foreign one', async () => {
    const { service, findTask } = build('ADMIN', null);

    await expect(add(service)).rejects.toThrow(NotFoundException);
    expect(findTask).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'task-1',
          tenant_id: 'tenant-1',
          workshop_order_id: 'order-1',
          workshop_order: { site_id: 'site-1' },
        },
      }),
    );
  });

  it('refuses an invoiced order', async () => {
    const { service } = build('ADMIN', {
      workshop_order: { status: WorkshopOrderStatus.INVOICED },
    });

    await expect(add(service)).rejects.toThrow(
      'Workshop order cannot be edited',
    );
  });
});

describe('AUT-644 WorkshopCoreLineService writes', () => {
  const build = (options: {
    entity: object;
    line?: object;
    existing?: object | null;
  }) => {
    const create = jest.fn(async () => ({ id: 'core-1' }));
    const updateMany = jest.fn(async () => ({ count: 1 }));
    const tx = {
      $queryRaw: jest.fn(async () => [{ id: 'task-1' }]),
      workshopTask: {
        findFirst: jest.fn(async () => ({
          workshop_order: { status: WorkshopOrderStatus.IN_PROGRESS },
        })),
        updateMany: jest.fn(async () => ({ count: 1 })),
      },
      site: {
        findFirst: jest.fn(async () => ({ legal_entity: options.entity })),
      },
      workshopTaskLineItem: {
        // The first read is the part line, the second the existing linked line.
        findFirst: jest
          .fn<() => Promise<object | null>>()
          .mockResolvedValueOnce(options.line ?? parent)
          .mockResolvedValue(options.existing ?? null),
        create,
        updateMany,
      },
      invoiceItem: {
        findFirst: jest.fn(async () => null),
        findMany: jest.fn(async () => []),
      },
      invoice: {
        findFirst: jest.fn(async () => null),
        findMany: jest.fn(async () => []),
      },
      workshopOrder: { findFirst: jest.fn(async () => null) },
    };
    const service = new WorkshopCoreLineService(
      asFake<PrismaService>({
        $transaction: async (run: (client: unknown) => unknown) => run(tx),
        workshopOrder: { findFirst: jest.fn(async () => null) },
      } as never),
      asFake<TenantContextService>({
        getTenantId: async () => 'tenant-1',
        getAuthenticatedUser: () => ({ role: 'ADMIN' }),
      } as never),
      asFake<SiteContextService>({ getSiteId: async () => 'site-1' }),
    );
    return { service, create, updateMany };
  };
  const addCharge = (service: WorkshopCoreLineService) =>
    service.addCoreLine('order-1', 'task-1', 'part-1', { kind: 'CORE_CHARGE' });
  const setValue = (service: WorkshopCoreLineService) =>
    service.setCoreValue('order-1', 'task-1', 'part-1', { coreValueNet: 80 });

  it('stores the added charge linked to its part, at its rate', async () => {
    const { service, create } = build({ entity: at() });

    await expect(addCharge(service)).resolves.toEqual({ id: 'core-1' });
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tenant_id: 'tenant-1',
        line_kind: InvoiceLineKind.CORE_CHARGE,
        linked_line_id: 'part-1',
        tax_rate: parent.tax_rate,
      }),
    });
  });

  it('refuses a second line of the same kind', async () => {
    const { service, create } = build({
      entity: at(),
      existing: { id: 'core-0' },
    });

    await expect(addCharge(service)).rejects.toMatchObject({
      response: { code: 'CORE_LINE_EXISTS' },
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses a core value for an Austrian entity', async () => {
    const { service, updateMany } = build({ entity: at() });

    await expect(setValue(service)).rejects.toMatchObject({
      response: { code: 'ALTTEIL_VAT_NOT_APPLICABLE' },
    });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('refuses a core value on a line that is no exchange part', async () => {
    const { service, updateMany } = build({
      entity: de,
      line: { ...parent, line_kind: null },
    });

    await expect(setValue(service)).rejects.toMatchObject({
      response: { code: 'CORE_LINE_NOT_EXCHANGE_PART' },
    });
    expect(updateMany).not.toHaveBeenCalled();
  });
});
