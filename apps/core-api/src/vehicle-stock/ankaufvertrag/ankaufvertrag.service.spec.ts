import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PermissionResolver } from '../../permissions/permission-resolver.js';
import { VehicleCostVisibility } from '../vehicle-cost-visibility.js';
import { AnkaufvertragService } from './ankaufvertrag.service.js';
import {
  contractPurchase,
  PURCHASE_ID,
  TENANT,
} from './ankaufvertrag.spec.support.js';
import { memberRow } from '../../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../../permissions/operation-types.js';

type Row = Record<string, unknown> & { version: number };

const ARCHIVE = {
  bucket: 'bucket',
  key: 'key',
  generation: '1',
  sha256: 'file-hash',
};

function costVisibilityFor(role: string) {
  const resolver = new PermissionResolver({
    tenantMember: {
      findFirst: jest
        .fn<(args: object) => Promise<object | null>>()
        .mockResolvedValue(memberRow(role as LegacyRole)),
    },
  } as never);
  return new VehicleCostVisibility(
    {
      getTenantId: async () => TENANT,
      getAuthenticatedUser: () => ({ userId: 'uid-1', role }),
    } as never,
    resolver,
  );
}

function setup(overrides: Record<string, unknown> = {}, role = 'OWNER') {
  let purchase = contractPurchase(overrides);
  const rows: Row[] = [];
  const prisma = {
    vehiclePurchase: {
      findFirst: jest.fn(async () => purchase),
      updateMany: jest
        .fn<(args: unknown) => Promise<{ count: number }>>()
        .mockResolvedValue({ count: 1 }),
    },
    vehiclePurchaseContractVersion: {
      findMany: jest.fn(async () =>
        [...rows].sort((a, b) => b.version - a.version),
      ),
      findFirst: jest.fn(
        async ({ where }: { where: { version: number } }) =>
          rows.find((row) => row.version === where.version) ?? null,
      ),
      create: jest.fn(async ({ data }: { data: Row }) => {
        rows.push({ ...data, createdAt: new Date() });
      }),
    },
    $transaction: jest.fn(async (run: (tx: unknown) => unknown) =>
      run({
        documentBrandProfile: { findFirst: jest.fn(async () => null) },
        $queryRaw: jest.fn(async () => []),
      }),
    ),
  };
  const archives = {
    renderAndArchive: jest.fn(async () => ARCHIVE),
    read: jest
      .fn<(ref: unknown, pointer: unknown) => Promise<Buffer>>()
      .mockResolvedValue(Buffer.from('%PDF')),
  };
  const service = new AnkaufvertragService(
    prisma as never,
    { getTenantId: async () => TENANT } as never,
    { listAuthorizedSiteIds: async () => ['site-1'] } as never,
    archives as never,
    costVisibilityFor(role),
  );
  return {
    service,
    prisma,
    archives,
    change: (next: Record<string, unknown>) => {
      purchase = contractPurchase({ ...overrides, ...next });
    },
  };
}

describe('AnkaufvertragService', () => {
  let context: ReturnType<typeof setup>;

  beforeEach(() => {
    context = setup();
  });

  it('shows no version before the first print', async () => {
    const state = await context.service.getState(PURCHASE_ID);
    expect(state.versions).toEqual([]);
    expect(state.up_to_date).toBe(false);
    expect(state.signed_copy).toBeNull();
  });

  it('shows the stored signed copy of the purchase', async () => {
    const uploadedAt = new Date();
    context.change({
      contract_filename: 'unterschrieben.pdf',
      contract_content_type: 'application/pdf',
      contract_size_bytes: 12,
      contract_uploaded_at: uploadedAt,
    });

    const state = await context.service.getState(PURCHASE_ID);
    expect(state.signed_copy).toEqual({
      filename: 'unterschrieben.pdf',
      contentType: 'application/pdf',
      sizeBytes: 12,
      uploadedAt: uploadedAt.toISOString(),
    });
  });

  it('keeps the version while the purchase is unchanged', async () => {
    await context.service.createVersion(PURCHASE_ID);
    const state = await context.service.createVersion(PURCHASE_ID);

    expect(state.versions.map((row) => row.version)).toEqual([1]);
    expect(state.up_to_date).toBe(true);
    expect(context.archives.renderAndArchive).toHaveBeenCalledTimes(1);
  });

  it('makes a new version for a changed purchase and keeps the old one readable', async () => {
    await context.service.createVersion(PURCHASE_ID);
    context.change({ purchase_price: new Prisma.Decimal('11000') });
    expect((await context.service.getState(PURCHASE_ID)).up_to_date).toBe(
      false,
    );

    const state = await context.service.createVersion(PURCHASE_ID);
    expect(state.versions.map((row) => row.version)).toEqual([2, 1]);

    const old = await context.service.getVersionPdf(PURCHASE_ID, 1);
    expect(old.filename).toBe('ankaufvertrag-VP_2026_0007-v1.pdf');
    expect(context.archives.read).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: TENANT, purchaseId: PURCHASE_ID }),
      ARCHIVE,
    );
  });

  it('answers 404 for a version that does not exist', async () => {
    await expect(context.service.getVersionPdf(PURCHASE_ID, 3)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('reports a contract as outdated when the purchase can no longer be printed', async () => {
    await context.service.createVersion(PURCHASE_ID);
    context.change({ mileage: null });

    const state = await context.service.getState(PURCHASE_ID);
    expect(state.up_to_date).toBe(false);
    expect(state.versions).toHaveLength(1);
  });

  it('drops bank and amount when no loan is open', async () => {
    await context.service.saveDetails(PURCHASE_ID, {
      payment_way: 'CASH',
      loan_open: false,
      loan_bank: 'Beispielbank',
      loan_amount: 100,
      key_count: 1,
    });

    expect(context.prisma.vehiclePurchase.updateMany).toHaveBeenCalledWith({
      where: { id: PURCHASE_ID, tenant_id: TENANT },
      data: expect.objectContaining({
        loan_open: false,
        loan_bank: null,
        loan_amount: null,
      }),
    });
  });

  it('saves nothing when a free text holds an account number', async () => {
    await expect(
      context.service.saveDetails(PURCHASE_ID, {
        payment_way: 'BANK_TRANSFER',
        loan_open: false,
        key_count: 1,
        known_defects: 'AT611904300234573201',
      }),
    ).rejects.toMatchObject({
      response: { code: 'PURCHASE_CONTRACT_ACCOUNT_NUMBER' },
    });
    expect(context.prisma.vehiclePurchase.updateMany).not.toHaveBeenCalled();
  });

  describe('purchase price on a booked purchase (AUT-3578)', () => {
    async function printedThenReceived(role: string) {
      const booked = setup({}, role);
      await booked.service.createVersion(PURCHASE_ID);
      booked.change({ status: 'RECEIVED' });
      return booked;
    }

    it.each([
      ['prints', (s: AnkaufvertragService) => s.createVersion(PURCHASE_ID)],
      ['reads', (s: AnkaufvertragService) => s.getVersionPdf(PURCHASE_ID, 1)],
      [
        'reads the signed copy of',
        (s: AnkaufvertragService) => s.assertSignedCopyReadable(PURCHASE_ID),
      ],
    ])('SALES no longer %s the contract', async (_name, run) => {
      const { service } = await printedThenReceived('SALES');

      await expect(run(service)).rejects.toThrow(ForbiddenException);
    });

    it('SALES still prints and reads the contract of a draft', async () => {
      const { service } = setup({}, 'SALES');
      await service.createVersion(PURCHASE_ID);

      await expect(
        service.getVersionPdf(PURCHASE_ID, 1),
      ).resolves.toMatchObject({ body: Buffer.from('%PDF') });
    });

    it('ADMIN reads the contract of a received car', async () => {
      const { service } = await printedThenReceived('ADMIN');

      await expect(
        service.getVersionPdf(PURCHASE_ID, 1),
      ).resolves.toMatchObject({ body: Buffer.from('%PDF') });
    });
  });
});
