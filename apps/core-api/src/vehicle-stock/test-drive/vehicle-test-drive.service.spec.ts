import { describe, expect, it, vi } from 'vitest';
import { VehicleTestDriveService } from './vehicle-test-drive.service.js';

const row = (erase_after: Date | null) => ({
  id: 'd1',
  vehicle_id: 'v1',
  starts_at: new Date(),
  ends_at: new Date(),
  plate: 'W-PROBE1',
  mileage_out: null,
  known_damages: 'scratch',
  driver_name: 'Erna Erasable',
  driver_company_name: 'Erna KG',
  driver_address: 'Ring 1',
  driver_phone: '+43 1',
  licence_checked: true,
  licence_checked_name: 'Anna Huber',
  erase_after,
});

const serviceWith = (rows: unknown[]) =>
  new VehicleTestDriveService(
    {
      vehicleTestDrive: {
        findMany: vi.fn<() => Promise<unknown>>().mockResolvedValue(rows),
      },
    } as never,
    { getTenantId: async () => 't1' } as never,
    { getSiteId: async () => 's1' } as never,
  );

describe('VehicleTestDriveService after a GDPR erasure', () => {
  it('leaves the retained driver out of the ordinary list', async () => {
    const { data } = await serviceWith([row(new Date())]).list('v1');

    expect(data[0]).toMatchObject({
      plate: 'W-PROBE1',
      driverName: null,
      driverCompanyName: null,
      driverAddress: null,
      driverPhone: null,
      knownDamages: null,
    });
  });

  it('returns the retained driver in the restricted read', async () => {
    const until = new Date();
    const { data } = await serviceWith([row(until)]).driverRecords('v1');

    expect(data[0]).toMatchObject({
      driverName: 'Erna Erasable',
      retainUntil: until,
    });
  });
});
