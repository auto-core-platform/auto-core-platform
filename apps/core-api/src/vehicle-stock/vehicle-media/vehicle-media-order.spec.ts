import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import {
  followGalleryInListing,
  followListingInGallery,
} from './vehicle-media-order.js';

const scope = {
  tenantId: 'tenant-1',
  vehicleId: 'vehicle-1',
  siteId: 'site-1',
};

function fakeTx(listed: string[], gallery: string[] = []) {
  const listing = {
    id: 'listing-1',
    photos: listed.map((media_id) => ({ media_id })),
  };
  return {
    vehiclePurchase: {
      findFirst: vi
        .fn()
        .mockResolvedValueOnce({ id: 'purchase-1' })
        .mockResolvedValue(null),
    },
    vehicleListing: { findFirst: vi.fn().mockResolvedValue(listing) },
    vehicleListingPhoto: { deleteMany: vi.fn(), createMany: vi.fn() },
    vehicleMedia: {
      findMany: vi.fn().mockResolvedValue(gallery.map((id) => ({ id }))),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
}

const asTx = (tx: ReturnType<typeof fakeTx>) =>
  tx as unknown as Prisma.TransactionClient;

const listingOrder = (tx: ReturnType<typeof fakeTx>) =>
  tx.vehicleListingPhoto.createMany.mock.calls[0]?.[0].data.map(
    (row: { media_id: string }) => row.media_id,
  );

describe('vehicle photo order: the first photo is the cover', () => {
  it.each([
    ['sorts the listing like the gallery', ['a', 'b'], ['b', 'a'], ['b', 'a']],
    [
      'adds a new first photo to the listing',
      ['a', 'b'],
      ['x', 'a', 'b'],
      ['x', 'a', 'b'],
    ],
    [
      'leaves other excluded photos out',
      ['a', 'b'],
      ['b', 'x', 'a'],
      ['b', 'a'],
    ],
  ])('%s', async (_label, listed, gallery, expected) => {
    const tx = fakeTx(listed);

    await followGalleryInListing(asTx(tx), scope, gallery);

    expect(listingOrder(tx)).toEqual(expected);
  });

  it.each([
    ['the listing order is already right', ['a', 'b'], ['a', 'x', 'b']],
    ['the listing has no photos', [], ['a', 'b']],
  ])(
    'does not rewrite the listing when %s',
    async (_label, listed, gallery) => {
      const tx = fakeTx(listed);

      await followGalleryInListing(asTx(tx), scope, gallery);

      expect(tx.vehicleListingPhoto.deleteMany).not.toHaveBeenCalled();
      expect(tx.vehicleListingPhoto.createMany).not.toHaveBeenCalled();
    },
  );

  it('lets the listed photos lead the gallery and makes the first one the cover', async () => {
    const tx = fakeTx([], ['a', 'b', 'c']);

    await followListingInGallery(asTx(tx), scope, {
      previous: ['a', 'c'],
      next: ['c', 'a'],
    });

    expect(
      tx.vehicleMedia.updateMany.mock.calls
        .slice(1)
        .map(([args]) => [args.where.id, args.data.is_cover]),
    ).toEqual([
      ['c', true],
      ['a', false],
      ['b', false],
    ]);
  });

  it.each([
    ['is unchanged', ['a', 'b']],
    ['is not part of the patch', undefined],
    ['is emptied', []],
  ])('keeps the cover when the listing selection %s', async (_label, next) => {
    const tx = fakeTx([], ['b', 'a']);

    await followListingInGallery(asTx(tx), scope, {
      previous: ['a', 'b'],
      next,
    });

    expect(tx.vehicleMedia.updateMany).not.toHaveBeenCalled();
  });
});
