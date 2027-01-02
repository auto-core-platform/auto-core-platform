import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  releaseReservations,
  reserveForTransfer,
  type ReservationDemand,
} from './stock-transfer-reservation.js';

const decimal = (value: string) => new Prisma.Decimal(value);
const NOW = new Date('2026-03-01T10:00:00.000Z');
const scope = { tenantId: 'tenant-1', siteId: 'site-1', transferId: 't-2' };

const stock = (location: string, onHand: string, reserved = '0') => ({
  id: `stock-${location}`,
  catalog_item_id: 'item-1',
  location_id: location,
  quantity_on_hand: decimal(onHand),
  quantity_reserved: decimal(reserved),
});

const demand = (
  quantity: string,
  presetLocationId: string | null = null,
): ReservationDemand => ({
  catalogItemId: 'item-1',
  sku: 'BP-1',
  quantity: decimal(quantity),
  presetLocationId,
});

const heldBy = (location: string) => ({
  catalog_item_id: 'item-1',
  location_id: location,
  transfer: { transfer_number: 'TR-2026-0001' },
});

function setup(stocks: unknown[], others: unknown[] = []) {
  const tx = {
    // The row lock returns the locked rows with their quantities.
    $queryRaw: vi.fn().mockResolvedValue(stocks),
    inventoryStock: { findMany: vi.fn().mockResolvedValue(stocks) },
    stockTransferReservation: {
      findMany: vi.fn().mockResolvedValue(others),
      createMany: vi.fn(),
      // No expired holds unless a test says otherwise.
      updateManyAndReturn: vi.fn().mockResolvedValue([]),
    },
  };
  const atp = { changeReservedMany: vi.fn() };
  return { tx, atp, client: tx as never, atpService: atp as never };
}

const reserved = (atp: ReturnType<typeof setup>['atp']) =>
  (
    atp.changeReservedMany.mock.calls[0][1] as Array<{
      stockId: string;
      quantity: Prisma.Decimal;
    }>
  ).map(({ stockId, quantity }) => [stockId, String(quantity)]);

describe('reserveForTransfer (AUT-3548)', () => {
  it('reserves the preset bin first, then the fullest, for 7 days', async () => {
    const { tx, atp, client, atpService } = setup([
      stock('a', '1'),
      stock('b', '5'),
      stock('c', '2'),
    ]);

    await reserveForTransfer(client, atpService, scope, [demand('4', 'a')], {
      now: NOW,
    });

    expect(reserved(atp)).toEqual([
      ['stock-a', '1'],
      ['stock-b', '3'],
    ]);
    expect(
      tx.stockTransferReservation.createMany.mock.calls[0][0].data[0],
    ).toMatchObject({
      tenant_id: 'tenant-1',
      transfer_id: 't-2',
      site_id: 'site-1',
      location_id: 'a',
      expires_at: new Date('2026-03-08T10:00:00.000Z'),
    });
  });

  it('refuses when another transfer holds the last piece and names it', async () => {
    const { atp, client, atpService } = setup(
      [stock('a', '1', '1')],
      [heldBy('a')],
    );

    await expect(
      reserveForTransfer(client, atpService, scope, [demand('1')], {
        now: NOW,
      }),
    ).rejects.toMatchObject({
      response: {
        code: 'STOCK_TRANSFER_RESERVED_ELSEWHERE',
        sku: 'BP-1',
        transferNumber: 'TR-2026-0001',
        available: '0',
        requested: '1',
      },
    });
    expect(atp.changeReservedMany).not.toHaveBeenCalled();
  });

  it('refuses when the fixed source bin is taken by another transfer', async () => {
    const { client, atpService } = setup(
      [stock('a', '1', '1'), stock('b', '1')],
      [heldBy('a')],
    );

    await expect(
      reserveForTransfer(client, atpService, scope, [demand('1', 'a')], {
        now: NOW,
      }),
    ).rejects.toMatchObject({
      response: { code: 'STOCK_TRANSFER_RESERVED_ELSEWHERE' },
    });
  });

  it('reserves what is left, without refusing, for the rest of a partial shipment (AUT-3553)', async () => {
    const { atp, client, atpService } = setup(
      [stock('a', '2', '1')],
      [heldBy('a')],
    );

    await reserveForTransfer(client, atpService, scope, [demand('2')], {
      now: NOW,
      refuseHeldElsewhere: false,
    });

    expect(reserved(atp)).toEqual([['stock-a', '1']]);
  });

  it('allows a plain shortage and reserves what is there', async () => {
    const { atp, client, atpService } = setup([stock('a', '1')]);

    await reserveForTransfer(client, atpService, scope, [demand('3')], {
      now: NOW,
    });

    expect(reserved(atp)).toEqual([['stock-a', '1']]);
  });

  it('reserves nothing for a line approved with 0', async () => {
    const { tx, client, atpService } = setup([stock('a', '1')]);

    await reserveForTransfer(client, atpService, scope, [demand('0')], {
      now: NOW,
    });

    expect(tx.inventoryStock.findMany).not.toHaveBeenCalled();
  });
});

describe('releaseReservations (AUT-3548)', () => {
  const row = {
    site_id: 'site-1',
    catalog_item_id: 'item-1',
    location_id: 'a',
    quantity: decimal('1'),
  };

  it.each([
    ['gives the claimed stock back, summed per bin', [row, row], 1],
    ['gives nothing back when another release claimed it', [], 0],
  ])('%s', async (_title, claimed, releases) => {
    const { tx, atp, client, atpService } = setup([{ id: 'stock-a', ...row }]);
    tx.stockTransferReservation.updateManyAndReturn.mockResolvedValue(claimed);

    await releaseReservations(client, atpService, {
      tenant_id: 'tenant-1',
      transfer_id: 't-1',
    });

    expect(
      tx.stockTransferReservation.updateManyAndReturn.mock.calls[0][0].where,
    ).toEqual({
      tenant_id: 'tenant-1',
      transfer_id: 't-1',
      released_at: null,
    });
    expect(atp.changeReservedMany).toHaveBeenCalledTimes(releases);
    if (releases) {
      expect(reserved(atp)).toEqual([['stock-a', '2']]);
    }
  });
});
