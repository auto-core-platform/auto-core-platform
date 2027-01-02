import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { VendorService } from './vendor.service.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { AuditService } from '../audit/audit.service.js';

describe('VendorService', () => {
  let service: VendorService;

  const mockResolver = { resolve: vi.fn() };

  const mockAudit = { recordTenantMutation: vi.fn() };

  const mockPrisma = {
    $transaction: vi.fn(),
    vendorBankConfirmation: {
      findMany: vi.fn(),
    },
    vendor: {
      create: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      deleteMany: vi.fn(),
    },
    brand: {
      count: vi.fn(),
    },
    vendorArticle: {
      findMany: vi.fn(),
      count: vi.fn(),
    },
    auditLog: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
    },
    tenantMember: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    purchaseOrder: {
      count: vi.fn(),
      findMany: vi.fn(),
    },
    purchaseInvoice: {
      count: vi.fn(),
    },
    vehiclePurchase: {
      count: vi.fn(),
    },
    vehicleOrder: {
      count: vi.fn().mockResolvedValue(0),
    },
    vendorCreditNote: {
      count: vi.fn().mockResolvedValue(0),
    },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        VendorService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: AuditService, useValue: mockAudit },
        {
          provide: TenantContextService,
          useValue: {
            getTenantId: vi.fn().mockResolvedValue('tenant-1'),
            getAuthenticatedUser: vi
              .fn()
              .mockReturnValue({ userId: 'uid-1', tenantId: 'tenant-1' }),
          },
        },
        { provide: PermissionResolver, useValue: mockResolver },
        {
          provide: SiteContextService,
          useValue: {
            listAuthorizedSiteIds: vi
              .fn()
              .mockResolvedValue(['site-1', 'site-2']),
          },
        },
      ],
    }).compile();

    service = module.get<VendorService>(VendorService);
    vi.clearAllMocks();
    mockPrisma.$transaction.mockImplementation(
      (work: (tx: unknown) => unknown) => work(mockPrisma),
    );
    mockPrisma.vendor.findMany.mockResolvedValue([]);
    mockResolver.resolve.mockResolvedValue({
      permissions: new Set(['vendor.bank.manage']),
    });
  });

  describe('findOne linked records (AUT-1836)', () => {
    it('returns one total of links, tenant-scoped, without the raw _count', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue({
        id: 'v-1',
        _count: {
          purchase_orders: 1,
          purchase_invoices: 2,
          vehicle_purchases: 0,
          vehicle_orders: 0,
          vendorArticles: 1,
          vendorCreditNotes: 0,
        },
      });

      const result = await service.findOne('v-1');

      expect(result?.linked_records_count).toBe(4);
      expect(result).not.toHaveProperty('_count');
      expect(mockPrisma.vendor.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'v-1', tenant_id: 'tenant-1' },
        }),
      );
    });
  });

  describe('getOpenOrders (AUT-1842)', () => {
    it('lists only open orders at authorized sites, newest first, with a total', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue({ id: 'v-1' });
      mockPrisma.purchaseOrder.findMany.mockResolvedValue([{ id: 'po-1' }]);
      mockPrisma.purchaseOrder.count.mockResolvedValue(45);

      const result = await service.getOpenOrders('v-1', { page: 2, limit: 20 });

      const arg = mockPrisma.purchaseOrder.findMany.mock.calls[0][0];
      expect(arg.where).toEqual({
        tenant_id: 'tenant-1',
        vendor_id: 'v-1',
        status: { notIn: ['COMPLETED', 'CANCELLED'] },
        site_id: { in: ['site-1', 'site-2'] },
      });
      expect(arg.skip).toBe(20);
      expect(arg.take).toBe(20);
      expect(result.data).toEqual([{ id: 'po-1' }]);
      expect(result.meta).toEqual({
        page: 2,
        pageSize: 20,
        totalCount: 45,
        pageCount: 3,
        hasMore: true,
      });
    });

    it('narrows to a requested site and never widens to an unauthorized one', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue({ id: 'v-1' });
      mockPrisma.purchaseOrder.findMany.mockResolvedValue([]);
      mockPrisma.purchaseOrder.count.mockResolvedValue(0);

      await service.getOpenOrders('v-1', { siteId: 'site-2' });
      await service.getOpenOrders('v-1', { siteId: 'site-foreign' });

      const [first, second] = mockPrisma.purchaseOrder.findMany.mock.calls;
      expect(first[0].where.site_id).toEqual({ in: ['site-2'] });
      expect(second[0].where.site_id).toEqual({ in: [] });
    });

    it('lists every status with status=all without changing the open list or its meta (AUT-2644)', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue({ id: 'v-1' });
      mockPrisma.purchaseOrder.findMany.mockResolvedValue([{ id: 'po-1' }]);
      mockPrisma.purchaseOrder.count.mockResolvedValueOnce(45);

      const openBefore = await service.getOpenOrders('v-1', {
        page: 2,
        limit: 20,
      });
      mockPrisma.purchaseOrder.count.mockResolvedValueOnce(60);
      const all = await service.getOpenOrders('v-1', {
        page: 1,
        limit: 20,
        status: 'all',
      });
      mockPrisma.purchaseOrder.count.mockResolvedValueOnce(45);
      const openAfter = await service.getOpenOrders('v-1', {
        page: 2,
        limit: 20,
      });

      const [, allCall] = mockPrisma.purchaseOrder.findMany.mock.calls;
      expect(allCall[0].where).toEqual({
        tenant_id: 'tenant-1',
        vendor_id: 'v-1',
        site_id: { in: ['site-1', 'site-2'] },
      });
      expect(all.meta.totalCount).toBe(60);
      expect(openAfter.meta).toEqual(openBefore.meta);
      expect(
        mockPrisma.purchaseOrder.findMany.mock.calls[2][0].where.status,
      ).toEqual({
        notIn: ['COMPLETED', 'CANCELLED'],
      });
    });

    it('rejects a vendor of another tenant with 404', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue(null);

      await expect(service.getOpenOrders('v-x')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(mockPrisma.purchaseOrder.findMany).not.toHaveBeenCalled();
    });
  });

  describe('create', () => {
    const base = { name: 'ZZ', email: 'a@b.at', accountNumber: 'ZZ-1' };

    it('creates a vendor with the name only (email and account number stay null)', async () => {
      mockPrisma.vendor.create.mockResolvedValue({ id: 'v-name-only' });
      await service.create({ name: 'Händler ums Eck' });
      expect(mockPrisma.vendor.create.mock.calls[0][0].data).toMatchObject({
        tenant_id: 'tenant-1',
        name: 'Händler ums Eck',
        email: undefined,
        account_number: null,
      });
      expect(mockPrisma.vendor.findMany).not.toHaveBeenCalled();
    });

    it('stores a blank account number as null without a uniqueness lookup', async () => {
      mockPrisma.vendor.create.mockResolvedValue({ id: 'v-blank' });
      await service.create({ name: 'Händler ums Eck', accountNumber: '   ' });
      expect(mockPrisma.vendor.create.mock.calls[0][0].data).toMatchObject({
        account_number: null,
      });
      expect(mockPrisma.vendor.findMany).not.toHaveBeenCalled();
    });

    it('omits supportedBrands connect when brandIds is empty', async () => {
      mockPrisma.vendor.create.mockResolvedValue({ id: 'v-1' });

      await service.create({ ...base, brandIds: [] });

      expect(mockPrisma.brand.count).not.toHaveBeenCalled();
      const arg = mockPrisma.vendor.create.mock.calls[0][0];
      expect(arg.data.tenant_id).toBe('tenant-1');
      expect(arg.data.supportedBrands).toBeUndefined();
    });

    it('connects brands when brandIds are given', async () => {
      mockPrisma.brand.count.mockResolvedValue(2);
      mockPrisma.vendor.create.mockResolvedValue({ id: 'v-1' });

      await service.create({ ...base, brandIds: [1, 2] });

      const arg = mockPrisma.vendor.create.mock.calls[0][0];
      expect(arg.data.supportedBrands).toEqual({
        connect: [{ id: 1 }, { id: 2 }],
      });
    });

    it('rejects brands of another tenant with 400', async () => {
      mockPrisma.brand.count.mockResolvedValue(1);

      await expect(
        service.create({ ...base, brandIds: [1, 2] }),
      ).rejects.toThrow(BadRequestException);
      expect(mockPrisma.vendor.create).not.toHaveBeenCalled();
    });
  });

  describe('bank details (AUT-1828)', () => {
    const base = { name: 'ZZ', email: 'a@b.at', accountNumber: 'ZZ-1' };

    it('stores a normalized IBAN and BIC scoped to the tenant on create', async () => {
      mockPrisma.vendor.create.mockResolvedValue({ id: 'v-1' });

      await service.create({
        ...base,
        iban: 'AT61 1904 3002 3457 3201',
        bic: 'bkauatww',
      });

      expect(mockPrisma.vendor.create.mock.calls[0][0].data).toMatchObject({
        tenant_id: 'tenant-1',
        iban: 'AT611904300234573201',
        bic: 'BKAUATWW',
      });
    });

    it('rejects an invalid IBAN on create without writing', async () => {
      await expect(
        service.create({ ...base, iban: 'AT611904300234573202' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(mockPrisma.vendor.create).not.toHaveBeenCalled();
    });

    it('rejects an invalid IBAN on update without writing', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue({ id: 'v-1' });

      await expect(
        service.update('v-1', { iban: 'DE00 1234' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(mockPrisma.vendor.update).not.toHaveBeenCalled();
    });

    it('refuses bank changes without vendor.bank.manage (AUT-3702)', async () => {
      mockResolver.resolve.mockResolvedValue({ permissions: new Set() });
      mockPrisma.vendor.findFirst.mockResolvedValue({ id: 'v-1', iban: null });

      await expect(
        service.update('v-1', { iban: 'AT611904300234573201' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      // A wrong guess must not answer with the edit conflict.
      await expect(
        service.update('v-1', {
          iban: 'AT611904300234573201',
          expected: { iban: 'DE89370400440532013000' },
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        service.create({ ...base, bic: 'BKAUATWW' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(mockPrisma.vendor.update).not.toHaveBeenCalled();
      expect(mockPrisma.vendor.create).not.toHaveBeenCalled();
    });

    it('clears the IBAN with null and leaves the BIC alone', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue({
        id: 'v-1',
        iban: null,
        payment_term_days: null,
        skonto_days: null,
        skonto_percent: null,
      });
      mockPrisma.vendor.update.mockResolvedValue({ id: 'v-1' });

      await service.update('v-1', { iban: null });

      const data = mockPrisma.vendor.update.mock.calls[0][0].data;
      expect(data.iban).toBeNull();
      expect('bic' in data).toBe(false);
    });

    it('returns masked bank changes from the tenant audit log with the actor name', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue({ id: 'v-1' });
      mockPrisma.auditLog.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          {
            action: 'CREATE',
            before: null,
            after: { iban: 'AT61************3201' },
            changed_fields: null,
            actor_user_id: 'uid-1',
            occurred_at: new Date('2026-01-01T10:00:00Z'),
          },
        ]);
      mockPrisma.tenantMember.findMany.mockResolvedValueOnce([
        {
          user: {
            id: 'user-1',
            firebaseUid: 'uid-1',
            email: 'buchhaltung@example.test',
            firstName: 'Berta',
            lastName: 'Buch',
            employees: [],
          },
        },
      ]);

      const history = await service.getHistory('v-1');

      for (const call of mockPrisma.auditLog.findMany.mock.calls) {
        expect(call[0].where).toMatchObject({
          tenant_id: 'tenant-1',
          entity_type: 'Vendor',
          entity_id: 'v-1',
        });
      }
      expect(history).toEqual([
        expect.objectContaining({
          action: 'CREATE',
          actorName: 'Berta Buch',
          actorEmail: 'buchhaltung@example.test',
          changes: [
            expect.objectContaining({
              field: 'iban',
              newValue: 'AT61************3201',
            }),
          ],
        }),
      ]);
    });

    it('writes the creation to the audit log in the same transaction', async () => {
      mockPrisma.vendor.create.mockResolvedValue({
        id: 'v-1',
        name: 'Neu',
        iban: null,
      });

      await service.create({ name: 'Neu' });

      expect(mockAudit.recordTenantMutation).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'Vendor',
          entityId: 'v-1',
          action: 'CREATE',
        }),
        mockPrisma,
      );
    });

    it('answers 404 for the history of an unknown vendor', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue(null);

      await expect(service.getHistory('nope')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('account number unique per tenant (AUT-1833)', () => {
    const base = {
      name: 'Bosch Parts Direct',
      email: 'sales@bosch-parts.com',
      accountNumber: ' VEND-BOS ',
    };

    beforeEach(() => {
      mockPrisma.vendor.findFirst.mockReset();
      mockPrisma.vendor.findMany.mockReset();
      mockPrisma.vendor.findMany.mockResolvedValue([]);
    });

    it('answers 409 VENDOR_ACCOUNT_NUMBER_TAKEN naming the existing vendor and does not create', async () => {
      mockPrisma.vendor.findMany.mockResolvedValue([
        {
          id: 'v-existing',
          name: 'Bosch Parts Direct',
          account_number: 'vend-bos',
        },
      ]);

      const error = await service.create(base).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'VENDOR_ACCOUNT_NUMBER_TAKEN',
        existingVendorId: 'v-existing',
        existingVendorName: 'Bosch Parts Direct',
      });
      expect(mockPrisma.vendor.create).not.toHaveBeenCalled();
      expect(mockPrisma.vendor.findMany.mock.calls[0][0].where).toMatchObject({
        tenant_id: 'tenant-1',
        account_number: { contains: 'VEND-BOS', mode: 'insensitive' },
      });
    });

    it('finds a legacy value with surrounding spaces (existing "VEND-BOS ", new "VEND-BOS")', async () => {
      mockPrisma.vendor.findMany.mockResolvedValue([
        {
          id: 'v-legacy',
          name: 'Bosch Parts Direct',
          account_number: 'VEND-BOS ',
        },
      ]);

      await expect(
        service.create({ ...base, accountNumber: 'VEND-BOS' }),
      ).rejects.toMatchObject({
        response: {
          code: 'VENDOR_ACCOUNT_NUMBER_TAKEN',
          existingVendorId: 'v-legacy',
          existingVendorName: 'Bosch Parts Direct',
        },
      });
      expect(mockPrisma.vendor.create).not.toHaveBeenCalled();
    });

    it('ignores database matches that only overlap (wildcards, longer numbers)', async () => {
      mockPrisma.vendor.findMany.mockResolvedValue([
        { id: 'v-x', name: 'Other', account_number: 'VEND-01' },
        { id: 'v-y', name: 'Other', account_number: 'VEND_01-B' },
      ]);
      mockPrisma.vendor.create.mockResolvedValue({ id: 'v-1' });

      await service.create({ ...base, accountNumber: 'VEND_01' });

      expect(mockPrisma.vendor.create).toHaveBeenCalledTimes(1);
    });

    it('pre-filters the database by the account number as a literal, not a LIKE pattern', async () => {
      mockPrisma.vendor.findMany.mockResolvedValue([]);
      mockPrisma.vendor.create.mockResolvedValue({ id: 'v-1' });

      await service.create({ ...base, accountNumber: 'VEND_01' });

      const [args] = mockPrisma.vendor.findMany.mock.calls[0] as [
        { where: { account_number: unknown } },
      ];
      expect(args.where.account_number).toEqual({
        contains: 'VEND\\_01',
        mode: 'insensitive',
      });
    });

    it('keeps looking on the next page when the first page holds no exact match', async () => {
      const filler = Array.from({ length: 100 }, (_, i) => ({
        id: `f-${i}`,
        name: 'Filler',
        account_number: `VEND-BOS-${i}`,
      }));
      mockPrisma.vendor.findMany
        .mockResolvedValueOnce(filler)
        .mockResolvedValueOnce([
          { id: 'v-late', name: 'Late', account_number: 'VEND-BOS' },
        ]);

      await expect(service.create(base)).rejects.toMatchObject({
        response: { existingVendorId: 'v-late' },
      });
      expect(mockPrisma.vendor.findMany.mock.calls[1][0]).toMatchObject({
        cursor: { id: 'f-99' },
        skip: 1,
      });
    });

    it('stores the trimmed account number when it is free', async () => {
      mockPrisma.vendor.create.mockResolvedValue({ id: 'v-1' });

      await service.create(base);

      expect(
        mockPrisma.vendor.create.mock.calls[0][0].data.account_number,
      ).toBe('VEND-BOS');
    });

    it('maps a lost race at the unique index to the same 409', async () => {
      mockPrisma.vendor.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          {
            id: 'v-winner',
            name: 'Bosch Parts Direct',
            account_number: 'VEND-BOS',
          },
        ]);
      mockPrisma.vendor.create.mockRejectedValue({ code: 'P2002' });

      await expect(service.create(base)).rejects.toMatchObject({
        response: {
          code: 'VENDOR_ACCOUNT_NUMBER_TAKEN',
          existingVendorId: 'v-winner',
        },
      });
    });

    it('rethrows other create errors unchanged', async () => {
      const boom = new Error('db down');
      mockPrisma.vendor.create.mockRejectedValue(boom);

      await expect(service.create(base)).rejects.toBe(boom);
    });

    it('update refuses an account number another vendor holds', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValueOnce({
        id: 'v-1',
        account_number: 'OLD-1',
      });
      mockPrisma.vendor.findMany.mockResolvedValueOnce([
        { id: 'v-2', name: 'Other', account_number: 'VEND-BOS' },
      ]);

      await expect(
        service.update('v-1', { accountNumber: 'VEND-BOS' }),
      ).rejects.toMatchObject({
        response: {
          code: 'VENDOR_ACCOUNT_NUMBER_TAKEN',
          existingVendorId: 'v-2',
        },
      });
      expect(mockPrisma.vendor.update).not.toHaveBeenCalled();
    });

    it('update keeps an unchanged account number without a lookup (existing duplicates stay editable)', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValueOnce({
        id: 'v-1',
        account_number: 'VEND-BOS',
        payment_term_days: null,
        skonto_days: null,
        skonto_percent: null,
      });
      mockPrisma.vendor.update.mockResolvedValue({ id: 'v-1' });

      await service.update('v-1', { accountNumber: 'vend-bos', name: 'New' });

      expect(mockPrisma.vendor.findMany).not.toHaveBeenCalled();
      expect(mockPrisma.vendor.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'v-1' },
          data: expect.objectContaining({
            account_number: 'vend-bos',
            name: 'New',
          }),
        }),
      );
    });

    it('lists same-name and same-email vendors of the tenant as hints', async () => {
      mockPrisma.vendor.findMany.mockResolvedValue([
        {
          id: 'v-1',
          name: 'Bosch Parts Direct',
          email: 'other@x.at',
          account_number: 'A-1',
        },
        {
          id: 'v-2',
          name: 'Other',
          email: 'Sales@Bosch-Parts.com',
          account_number: 'A-2',
        },
      ]);

      const result = await service.findDuplicateCandidates({
        name: ' bosch parts direct ',
        email: 'sales@bosch-parts.com',
      });

      expect(result).toEqual([
        {
          id: 'v-1',
          name: 'Bosch Parts Direct',
          accountNumber: 'A-1',
          matchedOn: ['name'],
        },
        {
          id: 'v-2',
          name: 'Other',
          accountNumber: 'A-2',
          matchedOn: ['email'],
        },
      ]);
      expect(mockPrisma.vendor.findMany.mock.calls[0][0].where.tenant_id).toBe(
        'tenant-1',
      );
    });

    it('drops candidates that only match through LIKE wildcards', async () => {
      mockPrisma.vendor.findMany.mockResolvedValue([
        {
          id: 'v-1',
          name: '100X Teile',
          email: 'a@x.at',
          account_number: 'A-1',
        },
      ]);

      await expect(
        service.findDuplicateCandidates({ name: '100% Teile' }),
      ).resolves.toEqual([]);
    });

    const row = (id: string, extra: object) => ({
      id,
      name: id,
      email: null,
      account_number: null,
      vat_id: null,
      iban: null,
      ...extra,
    });

    it.each([
      ['similarName', { name: 'Teile Mueller' }, { name: 'Teile Müller GmbH' }],
      ['vatId', { vatId: 'atu 1234 5678' }, { vat_id: 'ATU12345678' }],
      [
        'iban',
        { iban: 'at61 1904 3002 3457 3201' },
        { iban: 'AT611904300234573201' },
      ],
    ])('names %s as the reason', async (reason, probe, stored) => {
      mockPrisma.vendor.findMany.mockResolvedValue([row('v-1', stored)]);
      mockResolver.resolve.mockResolvedValue({
        permissions: new Set(['vendor.bank.manage']),
      });

      const [candidate] = await service.findDuplicateCandidates(probe);

      expect(candidate.matchedOn).toEqual([reason]);
    });

    it('does not compare the IBAN without the bank right', async () => {
      mockResolver.resolve.mockResolvedValue({ permissions: new Set() });

      await expect(
        service.findDuplicateCandidates({ iban: 'AT611904300234573201' }),
      ).resolves.toEqual([]);
      expect(mockPrisma.vendor.findMany).not.toHaveBeenCalled();
    });

    it('returns no hints and does not query for empty input', async () => {
      await expect(
        service.findDuplicateCandidates({ name: '  ' }),
      ).resolves.toEqual([]);
      expect(mockPrisma.vendor.findMany).not.toHaveBeenCalled();
    });
  });

  describe('payment terms (AUT-1537)', () => {
    const base = { name: 'ZZ', email: 'a@b.at', accountNumber: 'ZZ-1' };

    it('stores payment term, Skonto days and percent on create', async () => {
      mockPrisma.vendor.create.mockResolvedValue({ id: 'v-1' });

      await service.create({
        ...base,
        paymentTermDays: 30,
        skontoDays: 14,
        skontoPercent: 2,
      });

      const arg = mockPrisma.vendor.create.mock.calls[0][0];
      expect(arg.data).toMatchObject({
        tenant_id: 'tenant-1',
        payment_term_days: 30,
        skonto_days: 14,
        skonto_percent: 2,
      });
    });

    it('rejects Skonto percent without Skonto days', async () => {
      await expect(
        service.create({ ...base, skontoPercent: 2 }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(mockPrisma.vendor.create).not.toHaveBeenCalled();
    });

    it('rejects a Skonto window that is not shorter than the payment term', async () => {
      await expect(
        service.create({
          ...base,
          paymentTermDays: 14,
          skontoDays: 14,
          skontoPercent: 2,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('checks Skonto days against the 30-day default when net days are empty', async () => {
      await expect(
        service.create({ ...base, skontoDays: 45, skontoPercent: 2 }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('AUT-3274: stores and clears the preset cost type, scoped to the tenant', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue({
        id: 'v-1',
        payment_term_days: null,
        skonto_days: null,
        skonto_percent: null,
      });
      mockPrisma.vendor.update.mockResolvedValue({ id: 'v-1' });

      await service.update('v-1', { defaultCostType: 'RENT' });
      await service.update('v-1', { defaultCostType: null });

      expect(mockPrisma.vendor.findFirst.mock.calls[0][0].where).toMatchObject({
        id: 'v-1',
        tenant_id: 'tenant-1',
      });
      expect(
        mockPrisma.vendor.update.mock.calls.map(
          (call: { data: { default_cost_type?: string | null } }[]) =>
            call[0].data.default_cost_type,
        ),
      ).toEqual(['RENT', null]);
    });

    it('validates an update against the stored terms and clears them with null', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue({
        id: 'v-1',
        payment_term_days: 30,
        skonto_days: 14,
        skonto_percent: '2.00',
      });
      mockPrisma.vendor.update.mockResolvedValue({ id: 'v-1' });

      await expect(
        service.update('v-1', { skontoDays: 30 }),
      ).rejects.toBeInstanceOf(BadRequestException);

      await service.update('v-1', { skontoDays: null, skontoPercent: null });
      const arg = mockPrisma.vendor.update.mock.calls[0][0];
      expect(arg.data).toMatchObject({
        skonto_days: null,
        skonto_percent: null,
      });
    });
  });

  describe('active status (AUT-1835)', () => {
    it('lists only active vendors unless includeInactive is set', async () => {
      mockPrisma.vendor.findMany.mockResolvedValue([]);

      await service.findAll();
      expect(mockPrisma.vendor.findMany.mock.calls[0][0].where).toEqual({
        is_active: true,
        tenant_id: 'tenant-1',
      });

      await service.findAll(undefined, true);
      expect(mockPrisma.vendor.findMany.mock.calls[1][0].where).toEqual({
        tenant_id: 'tenant-1',
      });
    });

    it('applies the active filter to paged lists and their count', async () => {
      mockPrisma.vendor.findMany.mockResolvedValue([]);
      mockPrisma.vendor.count.mockResolvedValue(0);

      await service.findAll({ where: { name: 'x' }, skip: 0, take: 10 });

      const where = { name: 'x', is_active: true, tenant_id: 'tenant-1' };
      expect(mockPrisma.vendor.findMany.mock.calls[0][0].where).toEqual(where);
      expect(mockPrisma.vendor.count).toHaveBeenCalledWith({ where });
    });

    it('deactivates and reactivates through update', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue({
        id: 'v-1',
        payment_term_days: null,
        skonto_days: null,
        skonto_percent: null,
      });
      mockPrisma.vendor.update.mockResolvedValue({ id: 'v-1' });

      await service.update('v-1', { isActive: false });
      expect(mockPrisma.vendor.update.mock.calls[0][0].data.is_active).toBe(
        false,
      );
      await service.update('v-1', { isActive: true });
      expect(mockPrisma.vendor.update.mock.calls[1][0].data.is_active).toBe(
        true,
      );
    });
  });

  describe('address and VAT ID (AUT-1829)', () => {
    const base = { name: 'ZZ', email: 'a@b.at', accountNumber: 'ZZ-1' };

    it('stores the address and a VAT ID without spaces, country upper case', async () => {
      mockPrisma.vendor.create.mockResolvedValue({ id: 'v1' });
      await service.create({
        ...base,
        addressStreet: ' Ring 1 ',
        addressZip: '1010',
        addressCity: 'Wien',
        addressCountry: 'at',
        vatId: 'atu 1234 5678',
      });
      expect(mockPrisma.vendor.create.mock.calls[0][0].data).toMatchObject({
        tenant_id: 'tenant-1',
        address_street: 'Ring 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
        vat_id: 'ATU12345678',
      });
    });

    it('rejects a VAT ID that does not fit the country with a field error code', async () => {
      await expect(
        service.create({ ...base, addressCountry: 'AT', vatId: 'DE123456789' }),
      ).rejects.toMatchObject({
        response: { code: 'VENDOR_VAT_ID_INVALID', field: 'vatId' },
      });
      await expect(
        service.create({ ...base, vatId: 'ATU123' }),
      ).rejects.toMatchObject({ response: { code: 'VENDOR_VAT_ID_INVALID' } });
      expect(mockPrisma.vendor.create).not.toHaveBeenCalled();
    });

    it.each(['garbage-uid', 'GA123456789', 'CH123456789', 'U12345678'])(
      'AUT-2574: rejects "%s" without an EU country prefix',
      async (vatId) => {
        await expect(service.create({ ...base, vatId })).rejects.toMatchObject({
          response: { code: 'VENDOR_VAT_ID_INVALID', field: 'vatId' },
        });
        expect(mockPrisma.vendor.create).not.toHaveBeenCalled();
      },
    );

    it('accepts an EU VAT ID of another country and maps GR to the EL prefix', async () => {
      mockPrisma.vendor.create.mockResolvedValue({ id: 'v1' });
      await service.create({
        ...base,
        addressCountry: 'FR',
        vatId: 'FR12345678901',
      });
      await service.create({
        ...base,
        addressCountry: 'GR',
        vatId: 'EL123456789',
      });
      expect(mockPrisma.vendor.create).toHaveBeenCalledTimes(2);
    });

    it('rejects a country that is not a two-letter code', async () => {
      await expect(
        service.create({ ...base, addressCountry: 'Austria' }),
      ).rejects.toMatchObject({
        response: { code: 'VENDOR_COUNTRY_INVALID', field: 'addressCountry' },
      });
    });

    it('checks an update against the stored country and clears a field with blank', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue({
        id: 'v1',
        address_country: 'AT',
        vat_id: null,
        skonto_percent: null,
      });
      await expect(
        service.update('v1', { vatId: 'DE123456789' }),
      ).rejects.toMatchObject({ response: { code: 'VENDOR_VAT_ID_INVALID' } });

      mockPrisma.vendor.update.mockResolvedValue({ id: 'v1' });
      await service.update('v1', { addressStreet: '', vatId: 'ATU12345678' });
      const data = mockPrisma.vendor.update.mock.calls[0][0].data;
      expect(data.address_street).toBeNull();
      expect(data.vat_id).toBe('ATU12345678');
      expect(data.address_city).toBeUndefined();
    });
  });

  it('AUT-2574: a stored non-EU VAT ID stays editable and the vendor can be deactivated', async () => {
    mockPrisma.vendor.findFirst.mockResolvedValue({
      id: 'v1',
      address_country: 'CH',
      vat_id: 'CHE123456789',
      skonto_percent: null,
    });
    mockPrisma.vendor.update.mockResolvedValue({ id: 'v1' });
    await expect(
      service.update('v1', { isActive: false }),
    ).resolves.toBeDefined();
    expect(mockPrisma.vendor.update.mock.calls[0][0].data).toMatchObject({
      is_active: false,
    });
    // The address card re-sends the unchanged VAT ID with a street fix.
    await expect(
      service.update('v1', {
        addressStreet: 'Neue Str. 2',
        vatId: 'CHE123456789',
      }),
    ).resolves.toBeDefined();
    await expect(
      service.update('v1', { vatId: 'CHE987654321' }),
    ).rejects.toMatchObject({ response: { code: 'VENDOR_VAT_ID_INVALID' } });
  });

  it('deletes vendor when unlinked', async () => {
    mockPrisma.vendor.findFirst.mockResolvedValue({ id: 'v-1' });
    mockPrisma.purchaseOrder.count.mockResolvedValue(0);
    mockPrisma.purchaseInvoice.count.mockResolvedValue(0);
    mockPrisma.vehiclePurchase.count.mockResolvedValue(0);
    mockPrisma.vendorArticle.count.mockResolvedValue(0);
    mockPrisma.vendor.deleteMany.mockResolvedValue({ id: 'v-1', count: 1 });

    await service.remove('v-1');

    expect(mockPrisma.vendor.deleteMany).toHaveBeenCalledWith({
      where: { id: 'v-1', tenant_id: 'tenant-1' },
    });
  });

  it('blocks delete when purchase records are linked', async () => {
    mockPrisma.vendor.findFirst.mockResolvedValue({ id: 'v-1' });
    mockPrisma.purchaseOrder.count.mockResolvedValue(1);
    mockPrisma.purchaseInvoice.count.mockResolvedValue(0);
    mockPrisma.vehiclePurchase.count.mockResolvedValue(0);
    mockPrisma.vendorArticle.count.mockResolvedValue(0);

    await expect(service.remove('v-1')).rejects.toThrow(BadRequestException);
  });

  it('blocks delete when vehicle purchases are linked', async () => {
    mockPrisma.vendor.findFirst.mockResolvedValue({ id: 'v-1' });
    mockPrisma.purchaseOrder.count.mockResolvedValue(0);
    mockPrisma.purchaseInvoice.count.mockResolvedValue(0);
    mockPrisma.vehiclePurchase.count.mockResolvedValue(1);
    mockPrisma.vendorArticle.count.mockResolvedValue(0);

    await expect(service.remove('v-1')).rejects.toThrow(BadRequestException);
  });

  it('counts links tenant-wide (no site filter) and reports code and counts', async () => {
    mockPrisma.vendor.findFirst.mockResolvedValue({ id: 'v-1' });
    mockPrisma.purchaseOrder.count.mockResolvedValue(2);
    mockPrisma.purchaseInvoice.count.mockResolvedValue(0);
    mockPrisma.vehiclePurchase.count.mockResolvedValue(1);
    mockPrisma.vendorArticle.count.mockResolvedValue(0);

    await expect(service.remove('v-1')).rejects.toMatchObject({
      response: {
        code: 'VENDOR_HAS_LINKED_RECORDS',
        purchaseOrders: '2',
        purchaseInvoices: '0',
        vehiclePurchases: '1',
        vendorArticles: '0',
      },
    });
    expect(mockPrisma.purchaseOrder.count).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', vendor_id: 'v-1' },
    });
    expect(mockPrisma.vehiclePurchase.count).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', vendor_id: 'v-1' },
    });
    expect(mockPrisma.vendor.deleteMany).not.toHaveBeenCalled();
  });

  it('blocks delete when vendor articles are linked', async () => {
    mockPrisma.vendor.findFirst.mockResolvedValue({ id: 'v-1' });
    mockPrisma.purchaseOrder.count.mockResolvedValue(0);
    mockPrisma.purchaseInvoice.count.mockResolvedValue(0);
    mockPrisma.vehiclePurchase.count.mockResolvedValue(0);
    mockPrisma.vendorArticle.count.mockResolvedValue(1);

    await expect(service.remove('v-1')).rejects.toThrow(BadRequestException);
  });

  it('throws not found when vendor is missing', async () => {
    mockPrisma.vendor.findFirst.mockResolvedValue(null);
    await expect(service.remove('missing')).rejects.toThrow(NotFoundException);
  });

  describe('findOne (AUT-1838)', () => {
    it('throws not found for an unknown vendor id', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue(null);
      await expect(
        service.findOne('00000000-0000-0000-0000-000000000000'),
      ).rejects.toThrow(NotFoundException);
    });

    it('scopes the lookup to the tenant, so a foreign tenant vendor is not found', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue(null);
      await expect(service.findOne('v-other-tenant')).rejects.toThrow(
        NotFoundException,
      );
      expect(mockPrisma.vendor.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'v-other-tenant', tenant_id: 'tenant-1' },
        }),
      );
    });

    it('returns the vendor when it exists', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue({
        id: 'v-1',
        _count: {
          purchase_orders: 0,
          purchase_invoices: 0,
          vehicle_purchases: 0,
          vehicle_orders: 0,
          vendorArticles: 0,
          vendorCreditNotes: 0,
        },
      });
      await expect(service.findOne('v-1')).resolves.toEqual({
        id: 'v-1',
        linked_records_count: 0,
      });
    });
  });

  describe('getArticles', () => {
    it('returns vendor articles with tenant and vendor scoping', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue({
        id: 'v-1',
        tenant_id: 'tenant-1',
      });
      mockPrisma.vendorArticle.findMany.mockResolvedValue([
        {
          id: 'va-1',
          tenant_id: 'tenant-1',
          vendor_id: 'v-1',
          vendor_article_no: 'ART-100',
          catalog_item: { id: 'c-1', sku: 'SKU-1', name: 'Brake Pad' },
        },
      ]);

      const result = await service.getArticles('v-1');

      expect(mockPrisma.vendor.findFirst).toHaveBeenCalledWith({
        where: { id: 'v-1', tenant_id: 'tenant-1' },
      });
      expect(mockPrisma.vendorArticle.findMany).toHaveBeenCalledWith({
        where: { tenant_id: 'tenant-1', vendor_id: 'v-1' },
        include: {
          catalog_item: {
            select: {
              id: true,
              sku: true,
              name: true,
            },
          },
        },
        orderBy: {
          vendor_article_no: 'asc',
        },
      });
      expect(result).toHaveLength(1);
      expect(result[0].vendor_article_no).toBe('ART-100');
    });

    it('throws not found when vendor does not exist for tenant', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue(null);
      await expect(service.getArticles('missing')).rejects.toThrow(
        NotFoundException,
      );
    });
  });
  describe('phone and contacts (AUT-1830)', () => {
    const base = { name: 'ZZ', email: 'a@b.at', accountNumber: 'ZZ-1' };

    it('stores the phone and contact persons on create, dropping blank fields', async () => {
      mockPrisma.vendor.create.mockResolvedValue({ id: 'v-1' });

      await service.create({
        ...base,
        phone: ' +43 1 234567 ',
        contacts: [
          { name: ' Huber ', role: 'Außendienst', phone: '', email: 'h@b.at' },
        ],
      });

      const arg = mockPrisma.vendor.create.mock.calls[0][0];
      expect(arg.data.tenant_id).toBe('tenant-1');
      expect(arg.data.phone).toBe('+43 1 234567');
      expect(arg.data.contacts).toEqual([
        { name: 'Huber', role: 'Außendienst', phone: null, email: 'h@b.at' },
      ]);
    });

    it('stores a contact with only a role with an empty name (AUT-3713)', async () => {
      mockPrisma.vendor.create.mockResolvedValue({ id: 'v-1' });

      await service.create({
        ...base,
        contacts: [{ role: ' Bestellannahme ', phone: '+43 1 555' }],
      });

      expect(mockPrisma.vendor.create.mock.calls[0][0].data.contacts).toEqual([
        { name: '', role: 'Bestellannahme', phone: '+43 1 555', email: null },
      ]);
    });

    it('keeps phone and contacts untouched on update when not sent, clears them when empty', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue({
        id: 'v-1',
        payment_term_days: null,
        skonto_days: null,
        skonto_percent: null,
      });
      mockPrisma.vendor.update.mockResolvedValue({ id: 'v-1' });

      await service.update('v-1', { name: 'New' });
      const untouched = mockPrisma.vendor.update.mock.calls[0][0];
      expect(untouched.data.phone).toBeUndefined();
      expect(untouched.data.contacts).toBeUndefined();

      await service.update('v-1', { phone: '', contacts: [] });
      const cleared = mockPrisma.vendor.update.mock.calls[1][0];
      expect(cleared.data.phone).toBeNull();
      expect(cleared.data.contacts).toEqual([]);
    });
  });

  describe('phone rule (AUT-2602)', () => {
    const stored = {
      id: 'v-1',
      payment_term_days: null,
      skonto_days: null,
      skonto_percent: null,
      phone: '12345',
      contacts: [{ name: 'Alt', phone: '01.234.567', email: null }],
    };

    it.each(['abc', '12345'])(
      'refuses the phone %j on create',
      async (phone) => {
        await expect(
          service.create({ name: 'ZZ', accountNumber: 'ZZ-1', phone }),
        ).rejects.toMatchObject({
          response: {
            field_issues: [{ field: 'phone', code: 'invalid_format' }],
          },
        });
      },
    );

    it('refuses a new invalid contact phone with its position', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue(stored);
      await expect(
        service.update('v-1', {
          contacts: [
            { name: 'Alt', phone: '01.234.567' },
            { name: 'Neu', phone: 'abc' },
          ],
        }),
      ).rejects.toMatchObject({
        response: {
          field_issues: [{ field: 'contacts.1.phone', code: 'invalid_format' }],
        },
      });
    });

    it('lets a legacy vendor and contact phone come back unchanged while another contact changes', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue(stored);
      mockPrisma.vendor.update.mockResolvedValue({ id: 'v-1' });

      await service.update('v-1', {
        phone: '12345',
        contacts: [
          { name: 'Alt', phone: '01.234.567', email: 'neu@b.at' },
          { name: 'Neu', phone: '+43 1 234567' },
        ],
      });

      const arg = mockPrisma.vendor.update.mock.calls[0][0];
      expect(arg.data.phone).toBe('12345');
      expect(arg.data.contacts).toHaveLength(2);
    });
  });

  describe('own customer number (AUT-1831)', () => {
    it('stores it trimmed on create and null when blank', async () => {
      mockPrisma.vendor.create.mockResolvedValue({ id: 'v-1' });
      await service.create({ name: 'ZZ', ownCustomerNumber: ' KD-4711 ' });
      await service.create({ name: 'ZY', ownCustomerNumber: '  ' });
      const [first, second] = mockPrisma.vendor.create.mock.calls;
      expect(first[0].data.own_customer_number).toBe('KD-4711');
      expect(first[0].data.tenant_id).toBe('tenant-1');
      expect(second[0].data.own_customer_number).toBeNull();
    });

    it('leaves it untouched on update when not sent and clears it when empty', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue({
        id: 'v-1',
        payment_term_days: null,
        skonto_days: null,
        skonto_percent: null,
      });
      mockPrisma.vendor.update.mockResolvedValue({ id: 'v-1' });
      await service.update('v-1', { name: 'New' });
      await service.update('v-1', { ownCustomerNumber: '' });
      const [untouched, cleared] = mockPrisma.vendor.update.mock.calls;
      expect(untouched[0].data.own_customer_number).toBeUndefined();
      expect(cleared[0].data.own_customer_number).toBeNull();
    });
  });

  describe('delivery data (AUT-3723)', () => {
    it('writes the sent fields only on a vendor of the own tenant', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue({
        id: 'v-1',
        payment_term_days: null,
        skonto_days: null,
        skonto_percent: null,
      });
      mockPrisma.vendor.update.mockResolvedValue({ id: 'v-1' });
      await service.update('v-1', {
        deliveryLeadDays: 2,
        orderCutoffTime: '14:00',
      });

      expect(mockPrisma.vendor.findFirst).toHaveBeenCalledWith({
        where: { id: 'v-1', tenant_id: 'tenant-1' },
      });
      const [[args]] = mockPrisma.vendor.update.mock.calls;
      expect(args.data).toMatchObject({
        delivery_lead_days: 2,
        order_cutoff_time: '14:00',
      });
      expect(args.data.extra_addresses).toBeUndefined();
    });
  });

  describe('concurrent edits (AUT-3701)', () => {
    const updatedAt = new Date();
    const row = {
      id: 'v-1',
      iban: 'DE89370400440532013000',
      skonto_percent: null,
      updatedAt,
    };
    const stale = {
      iban: 'AT611904300234573201',
      expected: { iban: 'GB82WEST12345698765432' },
    };

    it('answers 409 naming the actor of the same tenant and does not write', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue(row);
      mockPrisma.auditLog.findFirst.mockResolvedValue({ actor_user_id: 'u1' });
      mockPrisma.tenantMember.findMany.mockResolvedValue([
        { user: { firebaseUid: 'u1', email: 'acc@example.test' } },
      ]);

      const error = await service
        .update('v-1', stale)
        .catch((e: unknown) => e as ConflictException);

      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'VENDOR_CHANGED_CONFLICT',
        fields: 'iban',
        changedBy: 'acc@example.test',
      });
      expect(
        mockPrisma.auditLog.findFirst.mock.calls[0][0].where,
      ).toMatchObject({ tenant_id: 'tenant-1', entity_id: 'v-1' });
      expect(mockPrisma.vendor.update).not.toHaveBeenCalled();
    });

    it('guards the write with the tenant and the row version it checked', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue(row);
      mockPrisma.vendor.update.mockResolvedValue({ id: 'v-1' });

      await service.update('v-1', { bic: 'BKAUATWW', expected: { bic: null } });

      const arg = mockPrisma.vendor.update.mock.calls[0][0];
      expect(arg.where).toEqual({
        id: 'v-1',
        tenant_id: 'tenant-1',
        updatedAt,
      });
      expect(arg.data.iban).toBeUndefined();
    });

    it('re-checks against the new row when it changed between read and write', async () => {
      mockPrisma.vendor.findFirst
        .mockResolvedValueOnce({ ...row, bic: null })
        .mockResolvedValueOnce({ ...row, bic: 'GIBAATWW' });
      mockPrisma.vendor.update.mockRejectedValueOnce({ code: 'P2025' });
      mockPrisma.auditLog.findFirst.mockResolvedValue(null);

      await expect(
        service.update('v-1', { bic: 'BKAUATWW', expected: { bic: null } }),
      ).rejects.toThrow(ConflictException);
      expect(mockPrisma.vendor.update).toHaveBeenCalledTimes(1);
    });
  });
});
