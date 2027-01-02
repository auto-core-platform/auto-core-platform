import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { Prisma, SupplierReturnStatus } from '@prisma/client';
import { SupplierReturnDispatchService } from './supplier-return-dispatch.service.js';

const d = (value: number) => new Prisma.Decimal(value);

const row = {
  id: 'return-1',
  tenant_id: 'tenant-1',
  return_number: 'RS-2026-0007',
  status: SupplierReturnStatus.OPEN as SupplierReturnStatus,
  source: 'STOCK',
  vendor_id: 'vendor-1',
  vendor: { name: 'Parts vendor', email: 'parts@vendor.test' },
  return_deadline: null,
  createdAt: new Date('2026-01-05T10:00:00.000Z'),
  sent_at: null,
  lines: [
    {
      id: 'line-1',
      catalog_item_id: null,
      part_number: 'BP-1000',
      description: 'Brake pads',
      reason: 'DAMAGED',
      quantity: d(1),
      approved_quantity: null,
      unit_cost: d(80),
      deduction_percent: d(0),
      stocked: false,
      shipped_quantity: d(0),
      restocked_quantity: d(0),
      scrapped_quantity: d(0),
      refused_quantity: d(0),
      closed_reason: null,
      credits: [],
    },
  ],
};

describe('sending a return by e-mail (AUT-3298)', () => {
  const sendEmail = vi.fn();
  const state = { status: row.status };
  const supplierReturn = {
    findFirst: vi.fn(async () => ({ ...row, status: state.status })),
    updateMany: vi.fn(async ({ data }: { data: { status?: string } }) => {
      if (data.status) state.status = data.status as SupplierReturnStatus;
      return { count: 1 };
    }),
  };
  const tx = { supplierReturn, supplierReturnLine: { updateMany: vi.fn() } };
  const prisma = {
    ...tx,
    site: {
      findFirst: vi.fn(async () => ({
        name: 'Main',
        legal_entity: { name: 'Workshop', email: null },
      })),
    },
    $transaction: (run: (client: typeof tx) => unknown) => run(tx),
  };
  const service = new SupplierReturnDispatchService(
    prisma as never,
    { getTenantId: async () => 'tenant-1' } as never,
    { getSiteId: async () => 'site-1' } as never,
    {} as never,
    { render: async () => Buffer.from('%PDF-slip') } as never,
    { resolve: () => ({ send: sendEmail }) } as never,
  );

  const env = { ...process.env };
  beforeAll(() => {
    process.env.NOTIFICATION_EMAIL_MODE = 'fake';
    process.env.NOTIFICATION_EMAIL_FROM_ADDRESS = 'workshop@example.test';
  });
  afterAll(() => {
    process.env = env;
  });

  beforeEach(() => {
    state.status = SupplierReturnStatus.OPEN;
    sendEmail.mockReset();
  });

  it('attaches the slip and marks the return as sent', async () => {
    sendEmail.mockResolvedValue({ success: true, id: 'mail-1' });

    const sent = await service.send('return-1', { via: 'EMAIL' });

    expect(sent.status).toBe('SENT');
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const mail = JSON.stringify(sendEmail.mock.calls[0]);
    expect(mail).toContain('parts@vendor.test');
    expect(mail).toContain('RS-2026-0007.pdf');
  });

  it('keeps the return open when the e-mail fails', async () => {
    sendEmail.mockRejectedValue(new Error('down'));

    await expect(
      service.send('return-1', { via: 'EMAIL' }),
    ).rejects.toBeDefined();

    expect(state.status).toBe(SupplierReturnStatus.OPEN);
  });
});
