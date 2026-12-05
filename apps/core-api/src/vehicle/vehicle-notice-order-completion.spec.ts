import { VehicleNoticeStatus } from '@prisma/client';
import { completeNoticesForOrder } from './vehicle-notice-order-completion.js';

function buildTx(open: Array<Record<string, unknown>>, count = 1) {
  return {
    vehicleNotice: {
      findMany: jest.fn().mockResolvedValue(open),
      updateMany: jest.fn().mockResolvedValue({ count }),
    },
    auditLog: { create: jest.fn() },
  };
}

const notice = (id: string) => ({
  id,
  tenant_id: 'tenant-1',
  vehicle_id: 'vehicle-1',
  type: 'CAMPAIGN',
  title: 'Campaign',
  body: null,
  status: VehicleNoticeStatus.OPEN,
  external_ref: 'CAMP-1',
  resolved_at: null,
  resolved_workshop_order_id: 'order-1',
});

describe('completeNoticesForOrder', () => {
  it('closes every open notice planned on the order and audits each one', async () => {
    const tx = buildTx([notice('n-1'), notice('n-2')]);

    const closed = await completeNoticesForOrder(
      tx as never,
      'tenant-1',
      'order-1',
    );

    expect(closed).toBe(2);
    expect(tx.vehicleNotice.findMany.mock.calls[0][0].where).toEqual({
      tenant_id: 'tenant-1',
      status: VehicleNoticeStatus.OPEN,
      resolved_workshop_order_id: 'order-1',
    });
    expect(tx.vehicleNotice.updateMany).toHaveBeenCalledTimes(2);
    expect(tx.vehicleNotice.updateMany.mock.calls[0][0].data.status).toBe(
      VehicleNoticeStatus.DONE,
    );
    expect(tx.auditLog.create).toHaveBeenCalledTimes(2);
  });

  it('does nothing when no notice is planned on the order', async () => {
    const tx = buildTx([]);

    await expect(
      completeNoticesForOrder(tx as never, 'tenant-1', 'order-1'),
    ).resolves.toBe(0);
    expect(tx.vehicleNotice.updateMany).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });

  it('skips a notice that was closed concurrently', async () => {
    const tx = buildTx([notice('n-1')], 0);

    await expect(
      completeNoticesForOrder(tx as never, 'tenant-1', 'order-1'),
    ).resolves.toBe(0);
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });
});
