import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Prisma, PrismaClient } from '@prisma/client';
import request from 'supertest';
import sharp from 'sharp';
import { exifHasGpsIfd } from '../src/common/media/exif-has-gps-ifd.js';
import { VEHICLE_MEDIA_STORAGE } from '../src/vehicle-stock/vehicle-media/vehicle-media.storage.js';
import { registerVehicleMediaPurgeStorage } from '../src/vehicle-stock/vehicle-media/vehicle-media-purge.registry.js';
import { VehicleMediaService } from '../src/vehicle-stock/vehicle-media/vehicle-media.service.js';
import { InMemoryVehicleMediaStorage } from './support/in-memory-vehicle-media-storage.js';
import {
  createVehicleStockSuite,
  disposeVehicleStockSuite,
  vin,
} from './helpers/vehicle-stock-suite.js';
import { runWithTenantContext } from './tenant-test-utils.js';

const gpsFixture = new URL(
  '../src/common/media/fixtures/gps-oriented.jpg',
  import.meta.url,
);

const heicFixture = new URL(
  '../src/vehicle-stock/vehicle-media/fixtures/red-64x48.heic',
  import.meta.url,
);

describe('Vehicle stock photos (e2e)', () => {
  const mediaStorage = new InMemoryVehicleMediaStorage();
  let suite: Awaited<ReturnType<typeof createVehicleStockSuite>>;

  beforeAll(async () => {
    registerVehicleMediaPurgeStorage(mediaStorage);
    suite = await createVehicleStockSuite({
      configureModule: (builder) =>
        builder
          .overrideProvider(VEHICLE_MEDIA_STORAGE)
          .useValue(mediaStorage),
    });
  });

  afterAll(async () => {
    await disposeVehicleStockSuite(suite);
  });

  it('uploads a photo with portal variants and strips EXIF/GPS', async () => {
    const created = await suite.createAndReceive({
      vin: vin('PHOTO-1'),
      sellerType: 'VENDOR',
    });
    const vehicleId = created.received.vehicle_id;
    const source = await readFile(gpsFixture);
    const before = await sharp(source).metadata();
    expect(exifHasGpsIfd(before.exif!)).toBe(true);

    const uploadRes = await request(suite.app.getHttpServer())
      .post(`/api/vehicle-stock/${vehicleId}/photos`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .attach('file', source, 'photo.jpg')
      .expect(201);

    expect(uploadRes.body).toMatchObject({
      vehicleId,
      isCover: true,
      contentType: 'image/jpeg',
      variants: {
        portal_md: expect.objectContaining({ width: expect.any(Number) }),
        thumbnail: expect.objectContaining({ width: expect.any(Number) }),
      },
    });

    const keysToCheck = [
      uploadRes.body.variants.portal_md.storageKey.replace(
        '/portal_md.jpg',
        '/processed.jpg',
      ),
      uploadRes.body.variants.portal_md.storageKey,
      uploadRes.body.variants.thumbnail.storageKey,
    ];
    for (const key of keysToCheck) {
      const bytes = mediaStorage.objects.get(key);
      expect(bytes).toBeDefined();
      const after = await sharp(bytes).metadata();
      expect(after.exif).toBeUndefined();
    }
  });

  it('reorders photos and rejects foreign tenant access', async () => {
    const created = await suite.createAndReceive({
      vin: vin('PHOTO-2A'),
      sellerType: 'VENDOR',
    });
    const vehicleId = created.received.vehicle_id;
    const png = await sharp({
      create: { width: 40, height: 30, channels: 3, background: '#445566' },
    })
      .png()
      .toBuffer();

    const first = await request(suite.app.getHttpServer())
      .post(`/api/vehicle-stock/${vehicleId}/photos`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .attach('file', png, 'a.png')
      .expect(201);
    const second = await request(suite.app.getHttpServer())
      .post(`/api/vehicle-stock/${vehicleId}/photos`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .attach('file', png, 'b.png')
      .expect(201);

    const reorderRes = await request(suite.app.getHttpServer())
      .put(`/api/vehicle-stock/${vehicleId}/photos/reorder`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .send({ mediaIds: [second.body.id, first.body.id] })
      .expect(200);

    expect(reorderRes.body.map((row: { id: string }) => row.id)).toEqual([
      second.body.id,
      first.body.id,
    ]);

    await request(suite.app.getHttpServer())
      .put(`/api/vehicle-stock/${vehicleId}/photos/reorder`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .send({ mediaIds: [second.body.id, first.body.id, first.body.id] })
      .expect(400);

    await request(suite.app.getHttpServer())
      .get(`/api/vehicle-stock/${vehicleId}/photos`)
      .set('Authorization', `Bearer ${suite.otherAuthToken}`)
      .expect(404);
  });

  it('keeps a single cover photo and deletes stored objects', async () => {
    const created = await suite.createAndReceive({
      vin: vin('PHOTO-3'),
      sellerType: 'VENDOR',
    });
    const vehicleId = created.received.vehicle_id;
    const png = await sharp({
      create: { width: 50, height: 40, channels: 3, background: '#778899' },
    })
      .png()
      .toBuffer();

    const cover = await request(suite.app.getHttpServer())
      .post(`/api/vehicle-stock/${vehicleId}/photos`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .attach('file', png, 'cover.png')
      .expect(201);
    const other = await request(suite.app.getHttpServer())
      .post(`/api/vehicle-stock/${vehicleId}/photos`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .attach('file', png, 'other.png')
      .expect(201);

    const setCoverRes = await request(suite.app.getHttpServer())
      .post(
        `/api/vehicle-stock/${vehicleId}/photos/${other.body.id}/set-cover`,
      )
      .set('Authorization', `Bearer ${suite.authToken}`)
      .expect(200);
    expect(setCoverRes.body.isCover).toBe(true);

    const listed = await request(suite.app.getHttpServer())
      .get(`/api/vehicle-stock/${vehicleId}/photos`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .expect(200);
    const covers = listed.body.filter(
      (row: { isCover: boolean }) => row.isCover,
    );
    expect(covers).toHaveLength(1);
    expect(covers[0].id).toBe(other.body.id);

    const keysBefore = mediaStorage.objects.size;
    await request(suite.app.getHttpServer())
      .delete(`/api/vehicle-stock/${vehicleId}/photos/${cover.body.id}`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .expect(204);
    expect(mediaStorage.objects.size).toBeLessThan(keysBefore);
  });

  it('serves a converted HEIC photo, flags the list cover and deletes a listed photo', async () => {
    const created = await suite.createAndReceive({
      vin: vin('PHOTO-HEIC'),
      sellerType: 'VENDOR',
    });
    const vehicleId = created.received.vehicle_id;
    const server = suite.app.getHttpServer();
    const auth = `Bearer ${suite.authToken}`;

    const uploaded = await request(server)
      .post(`/api/vehicle-stock/${vehicleId}/photos`)
      .set('Authorization', auth)
      .attach('file', await readFile(heicFixture), 'iphone.heic')
      .expect(201);
    expect(uploaded.body).toMatchObject({
      contentType: 'image/jpeg',
      isCover: true,
    });
    const photoId = uploaded.body.id as string;

    const content = await request(server)
      .get(
        `/api/vehicle-stock/${vehicleId}/photos/${photoId}/content?variant=thumbnail`,
      )
      .set('Authorization', auth)
      .expect(200)
      .expect('Content-Type', 'image/jpeg');
    expect((await sharp(content.body as Buffer).metadata()).width).toBe(64);
    await request(server)
      .get(`/api/vehicle-stock/${vehicleId}/photos/${photoId}/content`)
      .set('Authorization', `Bearer ${suite.otherAuthToken}`)
      .expect(404);

    const list = await request(server)
      .get('/api/vehicle-stock?limit=100')
      .set('Authorization', auth)
      .expect(200);
    expect(
      list.body.data.find((row: { id: string }) => row.id === vehicleId),
    ).toMatchObject({ cover_photo_id: photoId });

    const listing = await request(server)
      .post(`/api/vehicle-stock/${vehicleId}/listing`)
      .set('Authorization', auth)
      .send({
        id: randomUUID(),
        expected_stock_purchase_id: created.purchase.id,
      })
      .expect(201);
    const listed = await request(server)
      .patch(`/api/vehicle-stock/${vehicleId}/listing`)
      .set('Authorization', auth)
      .send({
        expected_revision: listing.body.revision,
        photo_ids: [photoId],
      })
      .expect(200);

    await request(server)
      .delete(`/api/vehicle-stock/${vehicleId}/photos/${photoId}`)
      .set('Authorization', auth)
      .expect(204);

    const after = await request(server)
      .get(`/api/vehicle-stock/${vehicleId}/listing`)
      .set('Authorization', auth)
      .expect(200);
    expect(after.body.photos).toEqual([]);
    expect(after.body.revision).toBeGreaterThan(listed.body.revision);
  }, 60_000);

  it('keeps cover and first listing photo the same on every path', async () => {
    const created = await suite.createAndReceive({
      vin: vin('PHOTO-ORDER'),
      sellerType: 'VENDOR',
    });
    const vehicleId = created.received.vehicle_id;
    const server = suite.app.getHttpServer();
    const auth = `Bearer ${suite.authToken}`;
    const base = `/api/vehicle-stock/${vehicleId}`;
    const png = await sharp({
      create: { width: 50, height: 40, channels: 3, background: '#445566' },
    })
      .png()
      .toBuffer();
    const ids: string[] = [];
    for (const name of ['a.png', 'b.png']) {
      const uploaded = await request(server)
        .post(`${base}/photos`)
        .set('Authorization', auth)
        .attach('file', png, name)
        .expect(201);
      ids.push(uploaded.body.id as string);
    }
    const [a, b] = ids;
    const coverAndListing = async () => {
      const gallery = await request(server)
        .get(`${base}/photos`)
        .set('Authorization', auth)
        .expect(200);
      const listing = await request(server)
        .get(`${base}/listing`)
        .set('Authorization', auth)
        .expect(200);
      return {
        cover: gallery.body.find((row: { isCover: boolean }) => row.isCover)?.id,
        listed: listing.body.photos.map(
          (row: { media_id: string }) => row.media_id,
        ),
        revision: listing.body.revision as number,
      };
    };

    const listing = await request(server)
      .post(`${base}/listing`)
      .set('Authorization', auth)
      .send({
        id: randomUUID(),
        expected_stock_purchase_id: created.purchase.id,
      })
      .expect(201);
    await request(server)
      .patch(`${base}/listing`)
      .set('Authorization', auth)
      .send({ expected_revision: listing.body.revision, photo_ids: [b, a] })
      .expect(200);
    const patched = await coverAndListing();
    expect(patched).toMatchObject({ cover: b, listed: [b, a] });

    await request(server)
      .put(`${base}/photos/reorder`)
      .set('Authorization', auth)
      .send({ mediaIds: [a, b] })
      .expect(200);
    const sorted = await coverAndListing();
    expect(sorted).toMatchObject({ cover: a, listed: [a, b] });
    expect(sorted.revision).toBeGreaterThan(patched.revision);

    await request(server)
      .post(`${base}/photos/${b}/set-cover`)
      .set('Authorization', auth)
      .expect(200);
    expect(await coverAndListing()).toMatchObject({ cover: b, listed: [b, a] });
  }, 60_000);

  it('purges stored photo objects for a vehicle prefix', async () => {
    const created = await suite.createAndReceive({
      vin: vin('PHOTO-PURGE'),
      sellerType: 'VENDOR',
    });
    const vehicleId = created.received.vehicle_id;
    const png = await sharp({
      create: { width: 32, height: 24, channels: 3, background: '#aabbcc' },
    })
      .png()
      .toBuffer();

    await request(suite.app.getHttpServer())
      .post(`/api/vehicle-stock/${vehicleId}/photos`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .attach('file', png, 'purge.png')
      .expect(201);

    const prefix = `tenants/${suite.tenantId}/vehicles/${vehicleId}/media/`;
    expect(
      [...mediaStorage.objects.keys()].some((key) => key.startsWith(prefix)),
    ).toBe(true);

    const vehicleMediaService = suite.app.get(VehicleMediaService);
    await vehicleMediaService.purgeStoredObjectsForVehicle(
      suite.tenantId,
      vehicleId,
    );

    expect(
      [...mediaStorage.objects.keys()].filter((key) => key.startsWith(prefix)),
    ).toHaveLength(0);
  });

  function mediaObjectKeysForVehicle(vehicleId: string): string[] {
    const prefix = `tenants/${suite.tenantId}/vehicles/${vehicleId}/media/`;
    return [...mediaStorage.objects.keys()].filter((key) =>
      key.startsWith(prefix),
    );
  }

  async function createStockVehicleWithPhoto(
    vinTag: string,
  ): Promise<{
    vehicleId: string;
    purchaseId: string;
  }> {
    const created = await suite.createAndReceive({
      vin: vin(vinTag),
      sellerType: 'VENDOR',
    });
    const vehicleId = created.received.vehicle_id;
    const purchaseId = created.purchase.id as string;
    const png = await sharp({
      create: { width: 24, height: 18, channels: 3, background: '#112233' },
    })
      .png()
      .toBuffer();
    await request(suite.app.getHttpServer())
      .post(`/api/vehicle-stock/${vehicleId}/photos`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .attach('file', png, 'tx.png')
      .expect(201);
    return { vehicleId, purchaseId };
  }

  async function unlinkPurchaseAndDeleteVehicleInTx(
    tx: Prisma.TransactionClient,
    vehicleId: string,
    purchaseId: string,
  ): Promise<void> {
    await tx.vehiclePurchase.update({
      where: { tenant_id: suite.tenantId, id: purchaseId },
      data: { vehicle_id: null },
    });
    await tx.vehicleLedgerEntry.deleteMany({
      where: { tenant_id: suite.tenantId, vehicle_id: vehicleId },
    });
    await tx.vehicle.delete({
      where: { tenant_id: suite.tenantId, id: vehicleId },
    });
  }

  function batchDeleteVehiclePromises(
    db: PrismaClient,
    vehicleId: string,
    purchaseId: string,
  ) {
    return [
      db.vehiclePurchase.update({
        where: { tenant_id: suite.tenantId, id: purchaseId },
        data: { vehicle_id: null },
      }),
      db.vehicleLedgerEntry.deleteMany({
        where: { tenant_id: suite.tenantId, vehicle_id: vehicleId },
      }),
      db.vehicle.delete({
        where: { tenant_id: suite.tenantId, id: vehicleId },
      }),
    ];
  }

  async function runBatchVehicleDeleteTransaction(
    vehicleId: string,
    purchaseId: string,
    extraSteps: Prisma.PrismaPromise<unknown>[] = [],
  ): Promise<unknown> {
    return runWithTenantContext(suite.tenantId, () => {
      const db = suite.basePrisma.client;
      return db.$transaction([
        ...batchDeleteVehiclePromises(db, vehicleId, purchaseId),
        ...extraSteps,
      ]);
    });
  }

  it('defers vehicle media purge until an interactive transaction commits', async () => {
    const { vehicleId, purchaseId } =
      await createStockVehicleWithPhoto('TX-PURGE-C');
    expect(mediaObjectKeysForVehicle(vehicleId).length).toBeGreaterThan(0);

    await suite.prisma.$transaction(async (tx) => {
      await unlinkPurchaseAndDeleteVehicleInTx(tx, vehicleId, purchaseId);
      expect(mediaObjectKeysForVehicle(vehicleId).length).toBeGreaterThan(0);
    });

    expect(mediaObjectKeysForVehicle(vehicleId)).toHaveLength(0);
  });

  it('does not purge vehicle media when an interactive transaction rolls back', async () => {
    const { vehicleId, purchaseId } =
      await createStockVehicleWithPhoto('TX-PURGE-R');
    const keysBefore = mediaObjectKeysForVehicle(vehicleId);
    expect(keysBefore.length).toBeGreaterThan(0);

    await expect(
      suite.prisma.$transaction(async (tx) => {
        await unlinkPurchaseAndDeleteVehicleInTx(tx, vehicleId, purchaseId);
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');

    const stillThere = await suite.prisma.vehicle.findFirst({
      where: { tenant_id: suite.tenantId, id: vehicleId },
    });
    expect(stillThere).not.toBeNull();
    expect(mediaObjectKeysForVehicle(vehicleId)).toEqual(keysBefore);
  });

  it('defers vehicle media purge until a batch transaction commits', async () => {
    const { vehicleId, purchaseId } =
      await createStockVehicleWithPhoto('TX-PURGE-BATCH');
    expect(mediaObjectKeysForVehicle(vehicleId).length).toBeGreaterThan(0);

    await runBatchVehicleDeleteTransaction(vehicleId, purchaseId);

    expect(mediaObjectKeysForVehicle(vehicleId)).toHaveLength(0);
  });

  it('does not purge vehicle media when a batch transaction fails after delete', async () => {
    const { vehicleId, purchaseId } =
      await createStockVehicleWithPhoto('TX-PURGE-BF');
    const keysBefore = mediaObjectKeysForVehicle(vehicleId);
    expect(keysBefore.length).toBeGreaterThan(0);

    const db = suite.basePrisma.client;
    await expect(
      runBatchVehicleDeleteTransaction(vehicleId, purchaseId, [
        db.$executeRaw`SELECT (1 / 0)`,
      ]),
    ).rejects.toThrow();

    const stillThere = await suite.prisma.vehicle.findFirst({
      where: { tenant_id: suite.tenantId, id: vehicleId },
    });
    expect(stillThere).not.toBeNull();
    expect(mediaObjectKeysForVehicle(vehicleId)).toEqual(keysBefore);
  });
});
