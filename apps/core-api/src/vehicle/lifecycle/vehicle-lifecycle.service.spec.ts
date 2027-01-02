import {
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { describe, expect, it, vi, type Mock } from 'vitest';
import { VehicleLifecycleService } from './vehicle-lifecycle.service.js';

const TENANT = 'tenant-1';
const ID = 'vehicle-1';

const BLOCKER_MODELS = [
  'invoice',
  'salesOrder',
  'vehicleSale',
  'vehiclePurchase',
  'vehicleLedgerEntry',
  'vehicleDeposit',
  'vehicleNovaEntry',
  'legacyDocument',
  'workshopOrder',
  'loanerVehicle',
  'tyreSet',
  'tyreMeasurement',
  'tyreSetOutboundAssignment',
  'vehicleInspectionRecord',
  'inspectionReportIdentity',
  'inspectionExchangeImport',
  'externalInspectionResult',
  'inspectionMeasurementIdentity',
  'inspectionMeasurementImport',
  'inspectionMeasurement',
  'vehicleNotice',
  'vehicleValuationSnapshot',
  'vehicleMedia',
  'vehicleDocument',
  'vehicleListing',
  'staffTask',
  'pickerlContactLog',
  'vehicleArrivalCheck',
] as const;

type AsyncMock = Mock<(args?: unknown) => Promise<unknown>>;
const mock = (value: unknown): AsyncMock =>
  vi.fn<(args?: unknown) => Promise<unknown>>().mockResolvedValue(value);

function build(role: string | null = 'CUSTOMER', updated = 1) {
  const blockers = Object.fromEntries(
    BLOCKER_MODELS.map((model) => [model, { findFirst: mock(null) }]),
  ) as Record<(typeof BLOCKER_MODELS)[number], { findFirst: AsyncMock }>;
  const tx = {
    ...blockers,
    $queryRaw: mock([]),
    vehicle: {
      findFirst: mock(role === null ? null : { inventory_role: role }),
      findFirstOrThrow: mock({ id: ID }),
      updateMany: mock({ count: updated }),
      delete: mock({}),
    },
    registrationDocumentIntake: { findMany: mock([]) },
    externalIdMapping: { deleteMany: mock({ count: 0 }) },
    pickerlHiddenVehicle: { deleteMany: mock({ count: 0 }) },
    vehicleParty: { findFirst: mock(null), deleteMany: mock({ count: 1 }) },
  };
  const prisma = {
    ...tx,
    $transaction: (run: (client: typeof tx) => unknown) => run(tx),
  };
  const service = new VehicleLifecycleService(
    prisma as never,
    { getTenantId: () => Promise.resolve(TENANT) } as never,
  );
  return { service, tx };
}

async function errorCode(promise: Promise<unknown>): Promise<unknown> {
  const error = await promise.then(
    () => null,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(ConflictException);
  return ((error as ConflictException).getResponse() as { code: string }).code;
}

describe('VehicleLifecycleService (AUT-3642)', () => {
  it('decommissions with the reason, scoped to the tenant', async () => {
    const { service, tx } = build();

    await service.decommission(ID, 'SCRAPPED');

    expect(tx.vehicle.updateMany).toHaveBeenCalledWith({
      where: { id: ID, tenant_id: TENANT, decommissioned_at: null },
      data: {
        decommissioned_at: expect.any(Date),
        decommission_reason: 'SCRAPPED',
      },
    });
  });

  it('refuses a second decommission', async () => {
    const { service } = build('CUSTOMER', 0);
    await expect(errorCode(service.decommission(ID, 'SOLD'))).resolves.toBe(
      'VEHICLE_ALREADY_DECOMMISSIONED',
    );
  });

  it('reactivates and clears the reason', async () => {
    const { service, tx } = build();

    await service.reactivate(ID);

    expect(tx.vehicle.updateMany).toHaveBeenCalledWith({
      where: {
        id: ID,
        tenant_id: TENANT,
        decommissioned_at: { not: null },
      },
      data: { decommissioned_at: null, decommission_reason: null },
    });
  });

  it('refuses to reactivate an active vehicle', async () => {
    const { service } = build('CUSTOMER', 0);
    await expect(errorCode(service.reactivate(ID))).resolves.toBe(
      'VEHICLE_NOT_DECOMMISSIONED',
    );
  });

  it('refuses dealer stock and unknown vehicles', async () => {
    const stock = build('USED');
    await expect(stock.service.remove(ID)).rejects.toBeInstanceOf(
      UnprocessableEntityException,
    );
    expect(stock.tx.vehicle.delete).not.toHaveBeenCalled();

    const unknown = build(null);
    await expect(
      unknown.service.decommission(ID, 'SOLD'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(unknown.tx.vehicle.updateMany).not.toHaveBeenCalled();
  });

  it('deletes a vehicle without documents together with its parties', async () => {
    const { service, tx } = build();

    await service.remove(ID);

    expect(tx.vehicleParty.deleteMany).toHaveBeenCalledWith({
      where: { tenant_id: TENANT, vehicle_id: ID },
    });
    expect(tx.pickerlHiddenVehicle.deleteMany).toHaveBeenCalledWith({
      where: { tenant_id: TENANT, vehicle_id: ID },
    });
    expect(tx.vehicle.delete).toHaveBeenCalledWith({
      where: { id: ID, tenant_id: TENANT },
    });
  });

  it.each([
    ['invoice', 'VEHICLE_DELETE_HAS_DOCUMENTS'],
    ['workshopOrder', 'VEHICLE_DELETE_HAS_ORDERS'],
    ['tyreSet', 'VEHICLE_DELETE_HAS_TYRES'],
    ['vehicleNotice', 'VEHICLE_DELETE_HAS_HISTORY'],
    ['pickerlContactLog', 'VEHICLE_DELETE_HAS_HISTORY'],
    ['vehicleArrivalCheck', 'VEHICLE_DELETE_HAS_HISTORY'],
  ] as const)('keeps a vehicle with a %s (%s)', async (model, code) => {
    const { service, tx } = build();
    tx[model].findFirst.mockResolvedValue({ id: 'ref-1' });

    await expect(errorCode(service.remove(ID))).resolves.toBe(code);
    await expect(service.deletionCheck(ID)).resolves.toEqual({
      blocker: code,
    });
    expect(tx.vehicle.delete).not.toHaveBeenCalled();
  });

  it('keeps a vehicle whose ownership history is ended or imported', async () => {
    const { service, tx } = build();
    tx.vehicleParty.findFirst.mockResolvedValue({ id: 'party-1' });

    await expect(errorCode(service.remove(ID))).resolves.toBe(
      'VEHICLE_DELETE_HAS_HISTORY',
    );
    expect(tx.vehicleParty.findFirst).toHaveBeenCalledWith({
      where: {
        tenant_id: TENANT,
        vehicle_id: ID,
        OR: [{ source: { not: 'MANUAL' } }, { valid_to: { not: null } }],
      },
      select: { id: true },
    });
    expect(tx.vehicleParty.deleteMany).not.toHaveBeenCalled();
  });

  it('looks for blockers inside the tenant only', async () => {
    const { service, tx } = build();

    await expect(service.deletionCheck(ID)).resolves.toEqual({
      blocker: null,
    });
    for (const model of BLOCKER_MODELS) {
      expect(tx[model].findFirst).toHaveBeenCalledWith({
        where: { tenant_id: TENANT, vehicle_id: ID },
        select: { id: true },
      });
    }
  });
});
