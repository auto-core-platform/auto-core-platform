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
  const add = (service: WorkshopCoreLineService) =>
    service.addCoreLine('order-1', 'task-1', 'part-1', { kind: 'CORE_CHARGE' });

  it('refuses a technician', async () => {
    const { service, findTask } = build('TECH', null);

    await expect(add(service)).rejects.toThrow(ForbiddenException);
    expect(findTask).not.toHaveBeenCalled();
  });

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
