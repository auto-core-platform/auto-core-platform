import { describe, expect, it, vi } from 'vitest';
import { ConflictException } from '@nestjs/common';
import { RegistrationIntakeApplyService } from './registration-intake-apply.service.js';

const TENANT_ID = 'tenant-1';
const VEHICLE_ID = 'veh-1';

const vehicle = {
  id: VEHICLE_ID,
  vin: 'VIN-1',
  plate: 'W-1',
  customer_id: 'cust-old',
  identity_resolution_generation: null,
  identity_resolution_token: null,
  national_code: null,
  first_registration_date: null,
  co2_wltp_g_km: null,
  co2_nedc_g_km: null,
};

const ownerRow = {
  id: 'party-old',
  tenant_id: TENANT_ID,
  vehicle_id: VEHICLE_ID,
  customer_id: 'cust-old',
  role: 'OWNER',
  valid_from: new Date('2020-01-01T00:00:00.000Z'),
  valid_to: null,
  source: 'MANUAL',
  notes: null,
  createdAt: new Date('2020-01-01T00:00:00.000Z'),
};

function buildTx(updateCount = 1) {
  return {
    vehicle: {
      findFirst: vi.fn().mockResolvedValue(vehicle),
      updateMany: vi.fn().mockResolvedValue({ count: updateCount }),
    },
    customer: { findFirst: vi.fn().mockResolvedValue({ id: 'cust-new' }) },
    customFieldDefinition: { findMany: vi.fn().mockResolvedValue([]) },
    auditLog: { create: vi.fn().mockResolvedValue({}) },
    vehicleParty: {
      // The second read sees the ended OWNER, as it does in the database.
      findMany: vi
        .fn()
        .mockResolvedValueOnce([ownerRow])
        .mockResolvedValue([{ ...ownerRow, valid_to: new Date() }]),
      update: vi.fn().mockResolvedValue({}),
      create: vi
        .fn()
        .mockImplementation(({ data }) => ({ id: 'party-new', ...data })),
    },
  };
}

function updateExistingVehicle(
  tx: ReturnType<typeof buildTx>,
  dto: object,
  cleared: unknown[] = [],
) {
  const service = new RegistrationIntakeApplyService(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const run = (
    service as unknown as {
      updateExistingVehicle: (...args: unknown[]) => Promise<void>;
    }
  ).updateExistingVehicle.bind(service);
  return run(tx, TENANT_ID, VEHICLE_ID, 'cust-new', dto, cleared);
}

describe('RegistrationIntakeApplyService ownership correction', () => {
  const dto = {
    plate: 'W-1',
    ownershipCorrection: {
      expectedCustomerId: 'cust-old',
      nextCustomerId: 'cust-new',
    },
  };

  it('moves the OWNER party and customer_id together, not customer_id on its own', async () => {
    const tx = buildTx();

    await updateExistingVehicle(tx, dto);

    // The guarded update keeps the expected holder in its filter but writes no customer_id.
    const [guarded] = tx.vehicle.updateMany.mock.calls[0];
    expect(guarded.where).toMatchObject({ customer_id: 'cust-old' });
    expect(guarded.data).not.toHaveProperty('customer_id');
    expect(tx.vehicleParty.update).toHaveBeenCalledWith({
      where: { tenant_id_id: { tenant_id: TENANT_ID, id: 'party-old' } },
      data: { valid_to: expect.any(Date) },
    });
    expect(tx.vehicleParty.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        vehicle_id: VEHICLE_ID,
        customer_id: 'cust-new',
        role: 'OWNER',
        source: 'MANUAL',
      }),
    });
    expect(tx.vehicle.updateMany).toHaveBeenCalledWith({
      where: { id: VEHICLE_ID, tenant_id: TENANT_ID },
      data: { customer_id: 'cust-new' },
    });
    // AUT-4283: the replaced contact is a change of owner.
    expect(tx.vehicle.updateMany).toHaveBeenLastCalledWith({
      where: { id: VEHICLE_ID, tenant_id: TENANT_ID },
      data: { owner_change_count: { increment: 1 } },
    });
  });

  it.each([
    ['keeps', ['party-bill'], 1],
    ['ends', undefined, 0],
  ])('%s the payer with the correction (AUT-4697)', async (_, keep, copies) => {
    const tx = buildTx();
    const payerRow = { ...ownerRow, id: 'party-bill', role: 'BILL_TO' };
    tx.vehicleParty.findMany.mockReset();
    tx.vehicleParty.findMany
      .mockResolvedValueOnce([ownerRow, payerRow])
      .mockResolvedValue([{ ...ownerRow, valid_to: new Date() }]);

    await updateExistingVehicle(tx, {
      ...dto,
      ownershipCorrection: {
        ...dto.ownershipCorrection,
        keepPartyIds: keep,
      },
    });

    expect(tx.vehicleParty.update).toHaveBeenCalledWith({
      where: { tenant_id_id: { tenant_id: TENANT_ID, id: 'party-bill' } },
      data: { valid_to: expect.any(Date) },
    });
    const kept = tx.vehicleParty.create.mock.calls.filter(
      ([args]) => args.data.role === 'BILL_TO',
    );
    expect(kept).toHaveLength(copies);
  });

  it('AUT-4284: collects the fields the correction cleared', async () => {
    const tx = buildTx();
    tx.customFieldDefinition.findMany.mockResolvedValue([
      { key: 'nr', label: 'Nummer', label_en: 'Number' },
    ]);
    tx.vehicle.findFirst.mockResolvedValue({
      ...vehicle,
      custom_fields: { nr: 'FL-1' },
    });
    const cleared: unknown[] = [];

    await updateExistingVehicle(tx, dto, cleared);

    expect(cleared).toEqual([
      { key: 'nr', label: 'Nummer', label_en: 'Number' },
    ]);
  });

  it('writes no party when the holder changed under the guarded update', async () => {
    const tx = buildTx(0);

    await expect(updateExistingVehicle(tx, dto)).rejects.toThrow(
      ConflictException,
    );
    expect(tx.vehicleParty.create).not.toHaveBeenCalled();
    expect(tx.vehicleParty.update).not.toHaveBeenCalled();
  });

  it('leaves the owner alone without an ownership correction', async () => {
    const tx = buildTx();
    tx.vehicle.findFirst.mockResolvedValue({
      ...vehicle,
      customer_id: 'cust-new',
    });

    await updateExistingVehicle(tx, { plate: 'W-1' });

    expect(tx.vehicleParty.create).not.toHaveBeenCalled();
    expect(tx.vehicleParty.update).not.toHaveBeenCalled();
  });
});

function holderEvidence(holder: { firstName: string; lastName: string }) {
  const field = (normalized: unknown) => ({ normalized, confidence: 1 });
  return {
    documentKind: 'AT_ZULASSUNGSSCHEIN',
    warnings: [],
    fields: {
      vin: field('WVWZZZ1KZAUDIT0001'),
      plate: field('W1AUD'),
      holder: field(holder),
      make: field('VW'),
      model: field('Polo'),
      year: field(2020),
    },
  };
}

function buildApplyService(holder: { firstName: string; lastName: string }) {
  const tx = {
    site: {
      findFirst: vi
        .fn()
        .mockResolvedValue({ legal_entity: { country_iso: 'DE' } }),
    },
    registrationDocumentIntake: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    customer: { create: vi.fn().mockResolvedValue({ id: 'cust-new' }) },
    vehicle: {
      create: vi.fn().mockRejectedValue(new Error('stop after customer')),
    },
  };
  const prisma = {
    registrationDocumentIntake: {
      findFirst: vi.fn().mockResolvedValue({
        id: 'intake-1',
        state: 'AWAITING_REVIEW',
        site_id: 'site-1',
        evidence: holderEvidence(holder),
        match_snapshot: { cases: [], customers: [], vehicles: [] },
      }),
    },
    user: { findUnique: vi.fn().mockResolvedValue({ id: 'u-1' }) },
    tenantMember: { findFirst: vi.fn().mockResolvedValue({ id: 'm-1' }) },
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const service = new RegistrationIntakeApplyService(
    prisma as never,
    {
      getTenantId: () => Promise.resolve(TENANT_ID),
      getAuthenticatedUser: () => ({ role: 'ADMIN', userId: 'fb-1' }),
    } as never,
    { getSiteId: () => Promise.resolve('site-1') } as never,
    {} as never,
  );
  const apply = (dtoHolder: { firstName: string; lastName: string }) =>
    service.apply('intake-1', {
      vin: 'WVWZZZ1KZAUDIT0001',
      plate: 'W1AUD',
      holder: dtoHolder,
      nationalcode: null,
      firstRegistration: null,
      co2: null,
      make: 'VW',
      model: 'Polo',
      year: 2020,
    });
  return { tx, apply };
}

describe('RegistrationIntakeApplyService customer name rule (AUT-2229)', () => {
  it.each([
    { firstName: '  ', lastName: '  ' },
    { firstName: '', lastName: '' },
  ])(
    'rejects a blank holder %j with CUSTOMER_NAME_REQUIRED and creates no customer or vehicle',
    async (holder) => {
      const { tx, apply } = buildApplyService(holder);
      await expect(apply(holder)).rejects.toMatchObject({
        response: { code: 'CUSTOMER_NAME_REQUIRED' },
      });
      expect(tx.customer.create).not.toHaveBeenCalled();
      expect(tx.vehicle.create).not.toHaveBeenCalled();
    },
  );

  it('creates the customer with trimmed holder names', async () => {
    const holder = { firstName: ' Max ', lastName: ' Muster ' };
    const { tx, apply } = buildApplyService(holder);
    await expect(apply(holder)).rejects.toThrow();
    expect(tx.customer.create).toHaveBeenCalledWith({
      data: {
        tenant_id: TENANT_ID,
        address_country: 'DE',
        first_name: 'Max',
        last_name: 'Muster',
        type: 'PRIVATE',
      },
    });
  });
});
