import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from 'vitest';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { CostBearer, LoanerBookingStatus } from '@prisma/client';
import { LOANER_FEE_REASON_REQUIRED } from './loaner.constants.js';
import { setLoanerNowForTests } from './loaner-clock.js';
import { LoanerVehiclesService } from './loaner-vehicles.service.js';

const NOW = new Date('2026-10-13T09:00:00.000Z');

function bookingRow(orderId: string | null) {
  return {
    id: 'b-1',
    loaner_vehicle_id: 'lv-1',
    loaner_vehicle: { vehicle_id: 'v-1' },
    workshop_order_id: orderId,
    customer_id: 'c-1',
    planned_from: new Date('2026-10-10T08:00:00.000Z'),
    planned_to: new Date('2026-10-12T08:00:00.000Z'),
    status: LoanerBookingStatus.HANDED_OVER,
    handed_over_at: new Date('2026-10-10T09:00:00.000Z'),
    returned_at: null,
    odometer_out: 100,
    odometer_in: null,
    fuel_out: 80,
    fuel_in: null,
    damage_notes_out: null,
    damage_notes_in: null,
    driver_licence_checked: true,
    licence_checked_by_id: null,
    notes: null,
    agreed_daily_rate_cents: 3900,
    daily_rate_reason: null,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

const customerTask = {
  id: 'task-1',
  title: 'Service',
  sequence: 1,
  cost_bearer: CostBearer.CUSTOMER,
  line_items: [],
};

function setup(options: {
  orderId: string | null;
  orderStatus?: string;
  assertWriteAccess?: Mock;
  split?: boolean;
  tasks?: unknown[];
}) {
  const lineCreate = vi.fn().mockResolvedValue({ id: 'line-1' });
  const updateMany = vi.fn().mockResolvedValue({ count: 1 });
  const vehicleUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
  const tx = {
    vehicle: { updateMany: vehicleUpdateMany },
    loanerBooking: {
      updateMany,
      findFirstOrThrow: vi
        .fn()
        .mockResolvedValue(bookingRow(options.orderId)),
      findFirst: vi.fn().mockResolvedValue(null),
    },
    loanerVehicle: {
      findFirst: vi.fn().mockResolvedValue({ status: 'ON_LOAN' }),
      update: vi.fn().mockResolvedValue({}),
    },
    financeSettings: {
      findFirst: vi
        .fn()
        .mockResolvedValue({ split_invoicing_enabled: options.split ?? true }),
    },
    workshopOrder: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue({
        status: options.orderStatus ?? 'IN_PROGRESS',
        billing_round: 0,
      }),
    },
    workshopTask: {
      findMany: vi.fn().mockResolvedValue(options.tasks ?? [customerTask]),
      create: vi.fn().mockResolvedValue({ id: 'task-new' }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    invoice: {
      findMany: vi.fn().mockResolvedValue([] as unknown[]),
    },
    workshopTaskLineItem: { create: lineCreate },
    // The fee line's VAT rate: the site's country (AUT-4343).
    site: {
      findFirst: vi
        .fn()
        .mockResolvedValue({ legal_entity: { country_iso: 'AT' } }),
    },
    revenueGroup: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi
        .fn()
        .mockResolvedValue({ id: 7, name: 'Nicht steuerbar' }),
    },
    loanerCharge: { create: vi.fn().mockResolvedValue({}) },
    loanerChargeSettings: {
      findFirst: vi.fn().mockResolvedValue({
        fuel_price_cents_per_liter: 180,
        fuel_flat_fee_cents: 1000,
        non_taxable_revenue_group_id: 7,
        tax_types: null,
      }),
    },
    loanerVehicleDamage: {
      createMany: vi
        .fn()
        .mockImplementation(({ data }: { data: unknown[] }) =>
          Promise.resolve({ count: data.length }),
        ),
    },
  };
  const prisma = {
    loanerBooking: {
      findFirst: vi.fn().mockResolvedValue(bookingRow(options.orderId)),
    },
    workshopOrder: tx.workshopOrder,
    financeSettings: tx.financeSettings,
    invoice: tx.invoice,
    site: tx.site,
    revenueGroup: tx.revenueGroup,
    loanerChargeSettings: tx.loanerChargeSettings,
    loanerVehicle: { findFirst: vi.fn().mockResolvedValue(null) },
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const service = new LoanerVehiclesService(
    prisma as never,
    {
      getTenantId: vi.fn().mockResolvedValue('t-1'),
      getAuthenticatedUser: vi.fn().mockReturnValue({ role: 'ADMIN' }),
    } as never,
    { getSiteId: vi.fn().mockResolvedValue('s-1') } as never,
    { assertWriteAccess: options.assertWriteAccess ?? vi.fn() } as never,
  );
  return { service, lineCreate, updateMany, vehicleUpdateMany, prisma, tx };
}

describe('LoanerVehiclesService.returnBooking fee', () => {
  beforeEach(() => setLoanerNowForTests(NOW));
  afterEach(() => setLoanerNowForTests(undefined));

  const dto = { odometerIn: 200, fuelIn: 20 };

  it('attaches days x daily rate as FEE line on the linked order', async () => {
    const { service, lineCreate } = setup({ orderId: 'o-1' });
    const result = await service.returnBooking('b-1', dto);
    expect(result.feeOutcome).toBe('ATTACHED');
    const data = lineCreate.mock.calls[0][0].data;
    expect(data).toMatchObject({
      tenant_id: 't-1',
      workshop_task_id: 'task-1',
      type: 'FEE',
      item_no: 'LEIH',
      cost_bearer: CostBearer.CUSTOMER,
    });
    expect(Number(data.quantity)).toBe(3);
    expect(Number(data.unit_price)).toBe(32.5);
    expect(Number(data.gross_unit_price)).toBe(39);
  });

  it('raises the line version of the task before it adds the fee line (AUT-4693)', async () => {
    const { service, lineCreate, tx } = setup({ orderId: 'o-1' });
    await service.returnBooking('b-1', dto);
    expect(tx.workshopTask.updateMany).toHaveBeenCalledWith({
      where: { id: 'task-1', tenant_id: 't-1' },
      data: { line_items_version: { increment: 1 } },
    });
    expect(tx.workshopTask.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      lineCreate.mock.invocationCallOrder[0],
    );
  });

  it('takes the wheel-change task, else the first customer task, else its own (AUT-4693)', async () => {
    const warranty = {
      ...customerTask,
      id: 'task-w',
      cost_bearer: CostBearer.WARRANTY,
    };
    const wheels = { ...customerTask, id: 'task-r', title: 'Räderwechsel' };
    const taskOf = async (tasks: unknown[]) => {
      const { service, lineCreate } = setup({ orderId: 'o-1', tasks });
      await service.returnBooking('b-1', dto);
      return lineCreate.mock.calls[0][0].data.workshop_task_id;
    };
    await expect(taskOf([customerTask, wheels])).resolves.toBe('task-r');
    await expect(taskOf([warranty, customerTask])).resolves.toBe('task-1');
    await expect(taskOf([warranty])).resolves.toBe('task-new');
    await expect(taskOf([])).resolves.toBe('task-new');
  });

  it('puts the vehicle into PREPARATION on return when the vehicle asks for it (AUT-2018)', async () => {
    const { service, tx } = setup({ orderId: null });
    tx.loanerVehicle.findFirst.mockResolvedValue({
      status: 'ON_LOAN',
      prepare_after_return: true,
    });
    const result = await service.returnBooking('b-1', dto);
    expect(tx.loanerVehicle.update.mock.calls[0][0].data).toEqual({
      status: 'PREPARATION',
    });
    expect(result.vehicleStatus).toBe('PREPARATION');
  });

  it('sets the vehicle straight to AVAILABLE on return without the flag (AUT-2018)', async () => {
    const { service, tx } = setup({ orderId: null });
    tx.loanerVehicle.findFirst.mockResolvedValue({
      status: 'ON_LOAN',
      prepare_after_return: false,
    });
    const result = await service.returnBooking('b-1', dto);
    expect(tx.loanerVehicle.update.mock.calls[0][0].data).toEqual({
      status: 'AVAILABLE',
    });
    expect(result.vehicleStatus).toBe('AVAILABLE');
  });

  it('records new damages of the return tenant-scoped and reports the count', async () => {
    const { service, tx } = setup({ orderId: null });
    const result = await service.returnBooking('b-1', {
      ...dto,
      newDamages: [{ zone: 'REAR_RIGHT', note: 'Kratzer Stoßstange' }],
    });
    expect(result.newDamageCount).toBe(1);
    expect(tx.loanerVehicleDamage.createMany.mock.calls[0][0].data).toEqual([
      expect.objectContaining({
        tenant_id: 't-1',
        loaner_vehicle_id: 'lv-1',
        booking_id: 'b-1',
        phase: 'RETURN',
        zone: 'REAR_RIGHT',
      }),
    ]);
  });

  it('reports zero new damages without a damage list', async () => {
    const { service, tx } = setup({ orderId: null });
    const result = await service.returnBooking('b-1', dto);
    expect(result.newDamageCount).toBe(0);
    expect(tx.loanerVehicleDamage.createMany).not.toHaveBeenCalled();
  });

  it('advances the vehicle mileage to the return reading in the same transaction', async () => {
    const { service, vehicleUpdateMany } = setup({ orderId: null });
    await service.returnBooking('b-1', dto);
    expect(vehicleUpdateMany).toHaveBeenCalledWith({
      where: { id: 'v-1', tenant_id: 't-1' },
      data: { mileage: 200 },
    });
  });

  it('books an adjusted amount as one line with the reason', async () => {
    const { service, lineCreate, updateMany } = setup({ orderId: 'o-1' });
    await service.returnBooking('b-1', {
      ...dto,
      feeCents: 5000,
      feeReason: 'Tankdifferenz',
    });
    const data = lineCreate.mock.calls[0][0].data;
    expect(Number(data.quantity)).toBe(1);
    expect(Number(data.unit_price)).toBe(41.67);
    expect(Number(data.gross_unit_price)).toBe(50);
    expect(data.fitment_notes).toBe('Tankdifferenz');
    expect(updateMany.mock.calls[0][0].data.notes).toContain('Tankdifferenz');
  });

  it('books goodwill with zero customer share', async () => {
    const { service, lineCreate } = setup({ orderId: 'o-1' });
    await service.returnBooking('b-1', {
      ...dto,
      costBearer: CostBearer.GOODWILL,
      feeReason: 'Kulanz',
    });
    const data = lineCreate.mock.calls[0][0].data;
    expect(data.cost_bearer).toBe(CostBearer.GOODWILL);
    expect(Number(data.customer_share_pct)).toBe(0);
  });

  it('requires a reason for a changed amount, 0 or non-customer bearer', async () => {
    for (const extra of [
      { feeCents: 0 },
      { feeCents: 100 },
      { costBearer: CostBearer.WARRANTY },
    ]) {
      const { service, lineCreate } = setup({ orderId: 'o-1' });
      const error = await service
        .returnBooking('b-1', { ...dto, ...extra })
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BadRequestException);
      expect(
        ((error as BadRequestException).getResponse() as { code: string }).code,
      ).toBe(LOANER_FEE_REASON_REQUIRED);
      expect(lineCreate).not.toHaveBeenCalled();
    }
  });

  it('writes no line for 0 with reason, without order, or on an invoiced order', async () => {
    const zero = setup({ orderId: 'o-1' });
    expect(
      (
        await zero.service.returnBooking('b-1', {
          ...dto,
          feeCents: 0,
          feeReason: 'Kulanz',
        })
      ).feeOutcome,
    ).toBe('NOT_CHARGED');
    const none = setup({ orderId: null });
    expect((await none.service.returnBooking('b-1', dto)).feeOutcome).toBe(
      'NO_ORDER',
    );
    const invoiced = setup({ orderId: 'o-1', orderStatus: 'INVOICED' });
    expect((await invoiced.service.returnBooking('b-1', dto)).feeOutcome).toBe(
      'ORDER_INVOICED',
    );
    for (const s of [zero, none, invoiced]) {
      expect(s.lineCreate).not.toHaveBeenCalled();
    }
  });

  it('AUT-4050: adds no fee line once the invoice of its cost bearer is issued', async () => {
    const { service, lineCreate, tx } = setup({ orderId: 'o-1' });
    tx.invoice.findMany.mockResolvedValue([
      { cost_bearer: CostBearer.CUSTOMER, items: [] },
    ]);
    expect((await service.returnBooking('b-1', dto)).feeOutcome).toBe(
      'ORDER_INVOICED',
    );
    expect(lineCreate).not.toHaveBeenCalled();
  });

  it('rejects goodwill/warranty when split invoicing is off and books nothing', async () => {
    const { service, lineCreate, updateMany } = setup({
      orderId: 'o-1',
      split: false,
    });
    await expect(
      service.returnBooking('b-1', {
        ...dto,
        costBearer: CostBearer.GOODWILL,
        feeReason: 'Kulanz',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(updateMany).not.toHaveBeenCalled();
    expect(lineCreate).not.toHaveBeenCalled();
  });

  it('still books a customer line when split invoicing is off', async () => {
    const { service } = setup({ orderId: 'o-1', split: false });
    expect((await service.returnBooking('b-1', dto)).feeOutcome).toBe(
      'ATTACHED',
    );
  });

  it('keeps an unchanged return valid when the day boundary passes after the preview', async () => {
    const { service, lineCreate } = setup({ orderId: 'o-1' });
    // preview at 08:59 on day 3 (3 days), save at 09:01 (4 days)
    setLoanerNowForTests(new Date('2026-10-13T09:01:00.000Z'));
    const result = await service.returnBooking('b-1', dto);
    expect(result.feeOutcome).toBe('ATTACHED');
    expect(Number(lineCreate.mock.calls[0][0].data.quantity)).toBe(4);
  });

  it('keeps the amount on the booking, with the order line it went to (AUT-3985)', async () => {
    const { service, updateMany } = setup({ orderId: 'o-1' });
    await service.returnBooking('b-1', dto);
    expect(updateMany.mock.calls[1][0]).toEqual({
      where: { tenant_id: 't-1', id: 'b-1' },
      data: {
        fee_quantity_days: 3,
        fee_unit_price_cents: 3900,
        fee_cost_bearer: CostBearer.CUSTOMER,
        fee_line_item_id: 'line-1',
      },
    });
  });

  it('keeps the amount open without an order and when the bearer is already invoiced (AUT-3985)', async () => {
    const none = setup({ orderId: null });
    await none.service.returnBooking('b-1', dto);
    expect(none.updateMany.mock.calls[1][0].data.fee_line_item_id).toBeNull();

    const partly = setup({ orderId: 'o-1', orderStatus: 'COMPLETED' });
    partly.tx.invoice.findMany.mockResolvedValue([
      {
        cost_bearer: CostBearer.CUSTOMER,
        billing_round: 0,
        fully_credited_at: null,
        items: [],
      },
    ]);
    const result = await partly.service.returnBooking('b-1', dto);
    expect(result.feeOutcome).toBe('ORDER_INVOICED');
    expect(partly.lineCreate).not.toHaveBeenCalled();
    expect(partly.updateMany.mock.calls[1][0].data.fee_line_item_id).toBeNull();
  });

  it.each([
    [
      'a fully credited invoice',
      { billing_round: 1, fully_credited_at: NOW },
      false,
    ],
    [
      'an invoice of an earlier round',
      { billing_round: 0, fully_credited_at: null },
      false,
    ],
    [
      'an issued invoice of the current round',
      { billing_round: 1, fully_credited_at: null },
      true,
    ],
  ])(
    'on a reopened order with %s the preview and the return agree (AUT-3985)',
    async (_case, invoice, billed) => {
      const { service, tx, lineCreate } = setup({ orderId: 'o-1' });
      tx.workshopOrder.findFirst.mockResolvedValue({
        status: 'COMPLETED',
        billing_round: 1,
      });
      tx.invoice.findMany.mockResolvedValue([
        {
          ...invoice,
          cost_bearer: CostBearer.CUSTOMER,
          items: [],
          workshop_order: { billing_round: 1 },
        },
      ]);

      const preview = await service.getReturnCostPreview('b-1');
      const result = await service.returnBooking('b-1', dto);

      expect(preview.orderInvoiced).toBe(billed);
      expect(result.feeOutcome).toBe(billed ? 'ORDER_INVOICED' : 'ATTACHED');
      expect(lineCreate).toHaveBeenCalledTimes(billed ? 0 : 1);
    },
  );

  it('links an order chosen at the return only for the same customer and while billable (AUT-3985)', async () => {
    const linked = setup({ orderId: null });
    linked.tx.workshopOrder.findFirst.mockResolvedValue({
      customer_id: 'c-1',
      status: 'COMPLETED',
    });
    await linked.service.returnBooking('b-1', {
      ...dto,
      workshopOrderId: 'o-2',
    });
    expect(linked.updateMany.mock.calls[0][0].data.workshop_order_id).toBe(
      'o-2',
    );

    for (const order of [
      { customer_id: 'other', status: 'IN_PROGRESS' },
      { customer_id: 'c-1', status: 'INVOICED' },
      { customer_id: 'c-1', status: 'CANCELLED' },
    ]) {
      const refused = setup({ orderId: null });
      refused.tx.workshopOrder.findFirst.mockResolvedValue(order);
      await expect(
        refused.service.returnBooking('b-1', {
          ...dto,
          workshopOrderId: 'o-2',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(refused.updateMany).not.toHaveBeenCalled();
    }
  });

  it('previews the cost by actual duration', async () => {
    const { service } = setup({ orderId: 'o-1', orderStatus: 'INVOICED' });
    const preview = await service.getReturnCostPreview('b-1');
    expect(preview).toMatchObject({
      dailyRateCents: 3900,
      actualDays: 3,
      lateDays: 1,
      suggestedCents: 11700,
      fuelOut: 80,
      workshopOrderId: 'o-1',
      orderInvoiced: true,
      splitInvoicingEnabled: true,
    });
  });

  it('answers 403 on preview and return for roles without write access', async () => {
    const deny = vi.fn(() => {
      throw new ForbiddenException();
    });
    const { service, prisma, lineCreate } = setup({
      orderId: 'o-1',
      assertWriteAccess: deny,
    });
    await expect(service.getReturnCostPreview('b-1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.returnBooking('b-1', dto)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(lineCreate).not.toHaveBeenCalled();
  });
});

describe('LoanerVehiclesService.returnBooking further charges (AUT-3993)', () => {
  beforeEach(() => setLoanerNowForTests(NOW));
  afterEach(() => setLoanerNowForTests(undefined));

  const dto = { odometerIn: 200, fuelIn: 30 };
  const notice = 'data:application/pdf;base64,AAAA';

  function withTank(context: ReturnType<typeof setup>, tankLiters = 45) {
    context.prisma.loanerVehicle.findFirst.mockResolvedValue({
      tank_liters: tankLiters,
    });
    return context;
  }

  it('adds the missing fuel as its own line with the calculation', async () => {
    const { service, lineCreate, tx } = withTank(setup({ orderId: 'o-1' }));

    await service.returnBooking('b-1', { ...dto, charges: [{ kind: 'FUEL' }] });

    const fuel = lineCreate.mock.calls[1][0].data;
    // 80 % -> 30 % of 45 l = 22.5 l x 1.80 + 10.00 flat fee.
    expect(fuel.description).toBe(
      'Kraftstoff: 50 % von 45 l = 22,5 l × 1,80 €/l + Pauschale 10,00 €',
    );
    expect(Number(fuel.gross_unit_price)).toBe(50.5);
    expect(Number(fuel.tax_rate)).toBe(20);
    expect(tx.loanerCharge.create.mock.calls[0][0].data).toMatchObject({
      tenant_id: 't-1',
      booking_id: 'b-1',
      kind: 'FUEL',
      amount_cents: 5050,
      fee_line_item_id: 'line-1',
    });
  });

  it('bills a fine not taxable on its own account and the handling fee with VAT', async () => {
    const { service, lineCreate } = setup({ orderId: 'o-1' });

    await service.returnBooking('b-1', {
      ...dto,
      charges: [
        { kind: 'FINE', amountCents: 3600, attachmentDataUrl: notice },
        { kind: 'FINE_HANDLING', amountCents: 1200 },
      ],
    });

    const [fine, handling] = lineCreate.mock.calls
      .slice(1)
      .map(([call]) => call.data);
    expect(fine).toMatchObject({
      description: 'Weiterverrechnete Strafe (nicht steuerbar, Schadenersatz)',
      tax_reason: 'Schadenersatz',
      revenue_group_name: 'Nicht steuerbar',
    });
    expect(Number(fine.tax_rate)).toBe(0);
    expect(Number(fine.unit_price)).toBe(36);
    expect(Number(handling.tax_rate)).toBe(20);
    expect(handling.revenue_group_name).toBeUndefined();
  });

  // The tax table of the ticket: every kind in both countries.
  it.each(
    (
      [
        ['AT', 20],
        ['DE', 19],
      ] as const
    ).flatMap(([country, standard]) =>
      (
        [
          ['FUEL', standard],
          ['EXTRA_KM', standard],
          ['CLEANING', standard],
          ['TOLL', standard],
          ['FINE', 0],
          ['FINE_HANDLING', standard],
          ['DAMAGE', 0],
        ] as const
      ).map(([kind, rate]) => ({ country, kind, rate })),
    ),
  )('books $kind at $rate % in $country', async ({ country, kind, rate }) => {
    const { service, lineCreate, tx } = setup({ orderId: 'o-1' });
    tx.site.findFirst.mockResolvedValue({
      legal_entity: { country_iso: country },
    });

    await service.returnBooking('b-1', {
      ...dto,
      charges: [{ kind, amountCents: 3600, attachmentDataUrl: notice }],
    });

    const line = lineCreate.mock.calls[1][0].data;
    expect(Number(line.tax_rate)).toBe(rate);
    expect(line.tax_reason).toBe(rate === 0 ? 'Schadenersatz' : undefined);
    expect(line.revenue_group_name).toBe(
      rate === 0 ? 'Nicht steuerbar' : undefined,
    );
  });

  it('books a kind with the tax type stored in the settings', async () => {
    const { service, lineCreate, tx } = setup({ orderId: 'o-1' });
    tx.loanerChargeSettings.findFirst.mockResolvedValue({
      non_taxable_revenue_group_id: 7,
      tax_types: { FINE: 'STANDARD', TOLL: 'NON_TAXABLE' },
    });

    await service.returnBooking('b-1', {
      ...dto,
      charges: [
        { kind: 'FINE', amountCents: 3600, attachmentDataUrl: notice },
        { kind: 'TOLL', amountCents: 900 },
      ],
    });

    const [fine, toll] = lineCreate.mock.calls
      .slice(1)
      .map(([call]) => call.data);
    expect(fine.description).toBe('Weiterverrechnete Strafe');
    expect(Number(fine.tax_rate)).toBe(20);
    expect(fine.tax_reason).toBeUndefined();
    expect(toll.description).toBe(
      'Maut (nicht steuerbar, Schadenersatz)',
    );
    expect(Number(toll.tax_rate)).toBe(0);
  });

  it('keeps the charges open without a workshop order', async () => {
    const { service, lineCreate, tx } = setup({ orderId: null });

    await service.returnBooking('b-1', {
      ...dto,
      charges: [{ kind: 'TOLL', amountCents: 900 }],
    });

    expect(lineCreate).not.toHaveBeenCalled();
    expect(tx.loanerCharge.create.mock.calls[0][0].data).toMatchObject({
      kind: 'TOLL',
      fee_line_item_id: null,
    });
  });

  it.each([
    [{ kind: 'FINE' as const, amountCents: 3600 }, 'ATTACHMENT_REQUIRED'],
    [{ kind: 'CLEANING' as const }, 'AMOUNT_REQUIRED'],
    [{ kind: 'FUEL' as const }, 'FUEL_SETUP_MISSING'],
  ])('refuses %o with %s before the return is saved', async (charge, code) => {
    const { service, updateMany } = setup({ orderId: 'o-1' });

    await expect(
      service.returnBooking('b-1', { ...dto, charges: [charge] }),
    ).rejects.toMatchObject({
      response: { code: expect.stringContaining(code) as unknown },
    });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('refuses a damage line while the non-taxable account is not set', async () => {
    const { service, tx } = setup({ orderId: 'o-1' });
    tx.loanerChargeSettings.findFirst.mockResolvedValue(null);

    await expect(
      service.returnBooking('b-1', {
        ...dto,
        charges: [{ kind: 'DAMAGE', amountCents: 5000 }],
      }),
    ).rejects.toMatchObject({
      response: { code: 'LOANER_NON_TAXABLE_ACCOUNT_MISSING' },
    });
  });
});
