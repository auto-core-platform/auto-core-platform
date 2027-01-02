import { describe, expect, it, jest } from '@jest/globals';
import sharp from 'sharp';
import type { SignRepairOrderDto } from './dto/workshop-repair-order.dto.js';
import { WorkshopRepairOrderService } from './workshop-repair-order.service.js';

const ORDER = 'o1';

type World = {
  purpose?: string;
  status?: string;
  requirement?: string;
  taskIds?: string[];
  rows?: Record<string, unknown>[];
  approved?: boolean;
  role?: string;
  blind?: boolean;
  inSite?: boolean;
  limit?: number;
  unpriced?: boolean;
  priced?: boolean;
  startedTask?: boolean;
};

const line = (id: string, unitPrice: number) => ({
  id,
  type: 'PART',
  item_no: id,
  description: id,
  quantity: 1,
  unit_price: unitPrice,
  cost_bearer: null,
});

function setup(world: World = {}) {
  const tasks = () =>
    (world.taskIds ?? ['k1']).map((id) => ({
      id,
      title: `Task ${id}`,
      cost_bearer: 'CUSTOMER',
      line_items: [
        ...(world.priced ? [line(`${id}-p`, 50)] : []),
        ...(world.unpriced ? [line(`${id}-u`, 0)] : []),
      ],
    }));
  const order = () => ({
    order_number: 'WO-1',
    status: world.status ?? 'INTAKE',
    purpose: world.purpose ?? 'CUSTOMER_REPAIR',
    odometer: 1000,
    customer_id: 'c1',
    bill_to_customer_id: null,
    bill_to_customer: null,
    approval_limit_cents: world.limit ?? null,
    reported_issue: 'Noise',
    pickup_promised_at: null,
    callback_phone: null,
    customer: {
      type: 'PRIVATE',
      first_name: 'Eva',
      last_name: 'Berger',
      company_name: null,
      address_street: null,
      address_zip: null,
      address_city: null,
      phone: null,
      email: null,
      preferred_language: 'de',
    },
    vehicle: {
      make: 'VW',
      model: 'Golf',
      year: 2020,
      plate: 'W-1',
      vin: 'V1',
    },
    site: {
      timezone: 'Europe/Vienna',
      legal_entity_id: 'le1',
      legal_entity: {
        name: 'Muster',
        address_street: null,
        address_zip: null,
        address_city: null,
        phone: null,
        email: null,
      },
    },
    loaner_bookings: [],
    tasks: tasks(),
    repair_order_waiver_reason: null,
    repair_order_waived_at: null,
    repair_order_waived_by_user_id: null,
  });
  const create = jest.fn((_args: { data: Record<string, unknown> }) =>
    Promise.resolve({ id: 'ro1' }),
  );
  const updateRow = jest.fn((_args: { data: Record<string, unknown> }) =>
    Promise.resolve({ count: 1 }),
  );
  const updateOrder = jest.fn((_args: { data: Record<string, unknown> }) =>
    Promise.resolve({ count: 1 }),
  );
  const prisma = {
    user: {
      findUnique: () => Promise.resolve({ id: 'u1' }),
      findFirst: () => Promise.resolve({ id: 'u1' }),
    },
    tenantMember: { findFirst: () => Promise.resolve({ id: 'm1' }) },
    siteMembership: { findFirst: () => Promise.resolve({ id: 's' }) },
    workshopOrder: {
      findFirst: () => Promise.resolve(world.inSite === false ? null : order()),
      findFirstOrThrow: () => Promise.resolve(order()),
      updateMany: updateOrder,
    },
    legalEntity: {
      findFirst: () =>
        Promise.resolve({
          country_iso: 'AT',
          repair_order_requirement: world.requirement ?? 'REMIND',
        }),
    },
    repairOrderTermsVersion: {
      findFirst: () =>
        Promise.resolve({ version: 2, body_de: 'Text', body_en: '' }),
    },
    workshopRepairOrder: {
      create,
      updateMany: updateRow,
      findMany: ({ where }: { where: { status?: string } }) =>
        Promise.resolve(
          (world.rows ?? []).filter(
            (row) => !where.status || row.status === where.status,
          ),
        ),
      findFirst: () => Promise.resolve(world.rows?.[0] ?? null),
    },
    workshopEstimateVersion: {
      findFirst: () => Promise.resolve(world.approved ? { id: 'v' } : null),
    },
    workshopTask: {
      findFirst: () => Promise.resolve(world.startedTask ? { id: 'k1' } : null),
    },
    laborEntry: { findFirst: () => Promise.resolve(null) },
    taxRate: { findMany: () => Promise.resolve([]) },
    documentBrandProfile: { findFirst: () => Promise.resolve(null) },
    $queryRaw: () => Promise.resolve([{ id: 's1', is_active: true }]),
    $transaction: (work: (tx: unknown) => unknown) =>
      Promise.resolve(work(prisma)),
  };
  const audit = jest.fn((_entry: object, _tx: unknown) => Promise.resolve());
  const renderer = {
    renderRepairOrder: jest.fn(() => Promise.resolve(Buffer.from('%PDF-1'))),
  };
  const storage = {
    publishImmutableObject: jest.fn((_object: object) => Promise.resolve({})),
  };
  const tenantContext = {
    getTenantId: () => Promise.resolve('t1'),
    getAuthenticatedUser: () => ({
      userId: 'firebase-1',
      role: world.role ?? 'SALES',
    }),
  };
  const resolver = {
    resolve: () =>
      Promise.resolve({
        permissions: new Set(world.blind ? [] : ['customer.read']),
      }),
  };
  const service = new WorkshopRepairOrderService(
    prisma as never,
    tenantContext as never,
    { getSiteId: () => Promise.resolve('s1') } as never,
    renderer as never,
    storage as never,
    { recordTenantMutation: audit } as never,
    resolver as never,
  );
  return { service, create, updateRow, updateOrder, audit, renderer, storage };
}

jest.setTimeout(30_000);
process.env.INVOICE_PDF_BUCKET ??= 'test-bucket';

const signature = async () =>
  `data:image/png;base64,${(
    await sharp({
      create: { width: 20, height: 10, channels: 4, background: '#000' },
    })
      .png()
      .toBuffer()
  ).toString('base64')}`;

async function signDto(
  service: WorkshopRepairOrderService,
  patch: Partial<SignRepairOrderDto> = {},
): Promise<SignRepairOrderDto> {
  const state = await service.getState(ORDER);
  return {
    signature: await signature(),
    signedByName: 'Eva Berger',
    locale: 'de',
    priceMode: 'BY_EFFORT',
    channel: 'TABLET',
    contentSha256: state.draft!.contentSha256,
    ...patch,
  };
}

const signedRow = (taskIds: string[]) => ({
  id: 'ro0',
  status: 'SIGNED',
  channel: 'TABLET',
  signed_by_name: 'Eva Berger',
  signed_at: new Date(),
  created_at: new Date(),
  price_mode: 'BY_EFFORT',
  upper_limit_cents: null,
  terms_version: null,
  scan_storage_key: null,
  snapshot_json: { tasks: taskIds.map((id) => ({ id, title: id })) },
});

describe('WorkshopRepairOrderService (AUT-4909)', () => {
  it('asks for a signature while nothing is signed or approved', async () => {
    const state = await setup().service.getState(ORDER);
    expect(state).toMatchObject({
      requirement: 'REMIND',
      needed: true,
      signed: false,
      unsignedTaskIds: [],
    });
    expect(state.draft).toMatchObject({
      reportedIssue: 'Noise',
      linesTotalGrossCents: null,
      terms: { version: 2, de: 'Text', en: '' },
    });
  });

  it.each<[string, World]>([
    ['an approved estimate', { approved: true }],
    ['the setting "off"', { requirement: 'OFF' }],
    ['an internal order', { purpose: 'STOCK_PREP' }],
  ])('does not ask with %s', async (_name, world) => {
    const state = await setup(world).service.getState(ORDER);
    expect(state.needed).toBe(false);
  });

  it('marks a task added after the signature as not signed', async () => {
    const { service } = setup({
      taskIds: ['k1', 'k2'],
      rows: [signedRow(['k1'])],
    });
    const state = await service.getState(ORDER);
    expect(state.unsignedTaskIds).toEqual(['k2']);
    expect(state.needed).toBe(false);
  });

  it('shows no customer data and signs nothing without the right to read it', async () => {
    const { service, create } = setup({ blind: true, rows: [signedRow([])] });
    const state = await service.getState(ORDER);
    expect(state.draft).toBeNull();
    expect(state.documents[0].signedByName).toBeNull();
    for (const call of [
      service.print(ORDER, { locale: 'de', priceMode: 'BY_EFFORT' }),
      service.getPdf(ORDER, 'ro0'),
    ]) {
      await expect(call).rejects.toMatchObject({
        response: { code: 'WORKSHOP_REPAIR_ORDER_FORBIDDEN' },
      });
    }
    expect(create).not.toHaveBeenCalled();
  });

  it('answers 404 for an order of another site', async () => {
    const { service } = setup({ inSite: false });
    await expect(service.getState(ORDER)).rejects.toMatchObject({
      status: 404,
    });
  });

  it('freezes content, terms version, name and PDF and writes the upper limit', async () => {
    const { service, create, updateOrder } = setup();
    const dto = await signDto(service, {
      priceMode: 'UPPER_LIMIT',
      upperLimitCents: 45_000,
    });
    await expect(service.sign(ORDER, dto)).resolves.toEqual({ id: 'ro1' });
    const data = create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      status: 'SIGNED',
      channel: 'TABLET',
      signed_by_name: 'Eva Berger',
      terms_version: 2,
      upper_limit_cents: 45_000,
      snapshot_json: { terms: { version: 2, body: 'Text' } },
    });
    expect(data.pdf_sha256).toHaveLength(64);
    expect((data.retain_until as Date).toISOString()).toBe(
      `${new Date().getFullYear() + 7}-12-31T00:00:00.000Z`,
    );
    expect(updateOrder.mock.calls[0][0].data).toEqual({
      approval_limit_cents: 45_000,
    });
  });

  it('puts the signed limit into the history of the intake values', async () => {
    const { service, audit } = setup({ limit: 30_000 });
    const dto = await signDto(service, {
      priceMode: 'UPPER_LIMIT',
      upperLimitCents: 80_000,
    });
    await service.sign(ORDER, dto);
    expect(audit).toHaveBeenCalledWith(
      {
        entityType: 'WorkshopOrder',
        entityId: ORDER,
        action: 'UPDATE',
        source: 'workshop-order-intake-values',
        before: { approval_limit_cents: 30_000 },
        after: { approval_limit_cents: 80_000 },
      },
      expect.anything(),
    );
  });

  it('keeps the signature but not the limit on an invoiced order', async () => {
    const { service, create, updateOrder } = setup({ status: 'INVOICED' });
    const dto = await signDto(service, {
      priceMode: 'UPPER_LIMIT',
      upperLimitCents: 100,
    });
    await service.sign(ORDER, dto);
    expect(create).toHaveBeenCalled();
    expect(updateOrder).not.toHaveBeenCalled();
  });

  it('leaves the order limit alone for "by effort"', async () => {
    const { service, updateOrder } = setup();
    await service.sign(ORDER, await signDto(service));
    expect(updateOrder).not.toHaveBeenCalled();
  });

  it('refuses to sign content that changed after it was shown', async () => {
    const world: World = { taskIds: ['k1'] };
    const { service, create } = setup(world);
    const dto = await signDto(service);
    world.taskIds = ['k1', 'k2'];
    await expect(service.sign(ORDER, dto)).rejects.toMatchObject({
      response: { code: 'WORKSHOP_REPAIR_ORDER_CONTENT_CHANGED' },
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('files no printed sheet when the order changed while it rendered', async () => {
    const world: World = { taskIds: ['k1'] };
    const { service, create, renderer } = setup(world);
    renderer.renderRepairOrder.mockImplementationOnce(() => {
      world.taskIds = ['k1', 'k2'];
      return Promise.resolve(Buffer.from('%PDF-1'));
    });
    await expect(
      service.print(ORDER, { locale: 'de', priceMode: 'BY_EFFORT' }),
    ).rejects.toMatchObject({
      response: { code: 'WORKSHOP_REPAIR_ORDER_CONTENT_CHANGED' },
    });
    expect(create).not.toHaveBeenCalled();
  });

  it.each<[string, World, Partial<SignRepairOrderDto>, string]>([
    ['LINES without lines', {}, { priceMode: 'LINES' }, 'NO_LINES'],
    [
      'a limit without amount',
      {},
      { priceMode: 'UPPER_LIMIT' },
      'LIMIT_REQUIRED',
    ],
    ['an internal order', { purpose: 'STOCK_PREP' }, {}, 'INTERNAL'],
    ['a cancelled order', { status: 'CANCELLED' }, {}, 'CANCELLED'],
    [
      'a signature that is no PNG',
      {},
      { signature: 'data:x' },
      'SIGNATURE_INVALID',
    ],
  ])('refuses %s', async (_name, world, patch, code) => {
    const { service, create } = setup(world);
    await expect(
      service.sign(ORDER, await signDto(service, patch)),
    ).rejects.toMatchObject({
      response: { code: `WORKSHOP_REPAIR_ORDER_${code}` },
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('prints an unsigned sheet without writing the limit yet', async () => {
    const { service, create, updateOrder } = setup();
    await service.print(ORDER, {
      locale: 'en',
      priceMode: 'UPPER_LIMIT',
      upperLimitCents: 100,
    });
    expect(create.mock.calls[0][0].data).toMatchObject({
      status: 'PRINTED',
      channel: 'PAPER',
      terms_version: null,
    });
    expect(updateOrder).not.toHaveBeenCalled();
  });

  const day = (n: number) => new Date(Date.UTC(2000, 0, n));
  const printed = {
    status: 'PRINTED',
    upper_limit_cents: 5000,
    created_at: day(2),
    snapshot_json: { order_limit_cents: null },
  };
  const otherSigned = (patch: Record<string, unknown>) => ({
    ...signedRow([]),
    created_at: day(1),
    signed_at: day(1),
    ...patch,
  });
  const pdfFile = { originalname: 'scan.pdf', buffer: Buffer.from('%PDF-1.7') };

  it.each<[string, World]>([
    ['the order is cancelled', { status: 'CANCELLED', rows: [printed] }],
    [
      'a newer repair order is signed',
      { rows: [printed, otherSigned({ created_at: day(3) })] },
    ],
    [
      'the limit was changed after printing',
      { limit: 80_000, rows: [printed] },
    ],
  ])('files a scan but leaves the limit when %s', async (_name, world) => {
    const { service, updateRow, updateOrder } = setup(world);
    await service.uploadScan(ORDER, 'ro1', { signedByName: 'Eva' }, pdfFile);
    expect(updateRow.mock.calls[0][0].data).toMatchObject({ status: 'SIGNED' });
    expect(updateOrder).not.toHaveBeenCalled();
  });

  it('writes the limit of a later sheet over the one an older sheet set', async () => {
    const { service, updateOrder } = setup({
      limit: 3000,
      rows: [
        printed,
        otherSigned({ upper_limit_cents: 3000, signed_at: day(4) }),
      ],
    });
    await service.uploadScan(ORDER, 'ro1', { signedByName: 'Eva' }, pdfFile);
    expect(updateOrder.mock.calls[0][0].data).toEqual({
      approval_limit_cents: 5000,
    });
  });

  it.each<[string, World]>([
    ['alone', { unpriced: true }],
    ['among priced ones', { unpriced: true, priced: true }],
  ])('offers no price of the lines with an unpriced line %s', async (_n, w) => {
    const state = await setup(w).service.getState(ORDER);
    expect(state.draft!.linesTotalGrossCents).toBeNull();
  });

  it.each(['COMPLETED', 'INVOICED'])(
    'does not ask on a %s order',
    async (status) => {
      const { service } = setup({ status, requirement: 'REQUIRED' });
      await expect(service.getState(ORDER)).resolves.toMatchObject({
        needed: false,
        blocksWorkStart: false,
      });
    },
  );

  it('blocks the work start only while required and nothing has started', async () => {
    const state = (world: World) => setup(world).service.getState(ORDER);
    await expect(state({ requirement: 'REQUIRED' })).resolves.toMatchObject({
      blocksWorkStart: true,
    });
    await expect(
      state({ requirement: 'REQUIRED', startedTask: true }),
    ).resolves.toMatchObject({ needed: true, blocksWorkStart: false });
    await expect(state({})).resolves.toMatchObject({ blocksWorkStart: false });
  });

  it('counts an uploaded scan as signed and writes the limit then', async () => {
    const { service, updateRow, updateOrder, storage } = setup({
      rows: [printed],
    });
    await service.uploadScan(ORDER, 'ro1', { signedByName: 'Eva' }, pdfFile);
    expect(updateRow.mock.calls[0][0].data).toMatchObject({
      status: 'SIGNED',
      signed_by_name: 'Eva',
      scan_content_type: 'application/pdf',
      scan_filename: 'scan.pdf',
    });
    expect(updateOrder.mock.calls[0][0].data).toEqual({
      approval_limit_cents: 5000,
    });
    expect(storage.publishImmutableObject).toHaveBeenCalledWith(
      expect.objectContaining({
        key: expect.stringMatching(
          /^tenants\/t1\/orders\/o1\/repair-order\/ro1\/scan-[0-9a-f]{64}\.pdf$/,
        ),
      }),
    );
  });

  it('refuses a second scan and a file of another type', async () => {
    const signedAlready = setup({ rows: [{ ...printed, status: 'SIGNED' }] });
    await expect(
      signedAlready.service.uploadScan(
        ORDER,
        'ro1',
        { signedByName: 'Eva' },
        pdfFile,
      ),
    ).rejects.toMatchObject({
      response: { code: 'WORKSHOP_REPAIR_ORDER_ALREADY_SIGNED' },
    });
    const raced = setup({ rows: [printed] });
    raced.updateRow.mockResolvedValueOnce({ count: 0 });
    await expect(
      raced.service.uploadScan(ORDER, 'ro1', { signedByName: 'Eva' }, pdfFile),
    ).rejects.toMatchObject({
      response: { code: 'WORKSHOP_REPAIR_ORDER_ALREADY_SIGNED' },
    });
    await expect(
      setup({ rows: [printed] }).service.uploadScan(
        ORDER,
        'ro1',
        { signedByName: 'Eva' },
        { buffer: Buffer.from('plain') },
      ),
    ).rejects.toMatchObject({
      response: { code: 'WORKSHOP_REPAIR_ORDER_SCAN_TYPE' },
    });
  });

  it('records the reason to continue without a signature with who and when', async () => {
    const { service, updateOrder } = setup();
    await service.waive(ORDER, { reason: 'Key box' });
    expect(updateOrder.mock.calls[0][0].data).toMatchObject({
      repair_order_waiver_reason: 'Key box',
      repair_order_waived_by_user_id: 'u1',
    });
  });

  it('refuses a mechanic role', async () => {
    const { service } = setup({ role: 'TECH' });
    await expect(service.getState(ORDER)).rejects.toMatchObject({
      status: 403,
    });
  });
});
