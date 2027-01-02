import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_DOCUMENT_BRAND_THEME } from '../document-branding/theme-v1.js';
import { UnprocessableEntityException } from '@nestjs/common';
import {
  collectCustomerMissingFields,
  isMissingBrandingConfig,
  matchesBrandingVersion,
  isValidBrandLogoAsset,
  resolveBrandingSnapshot,
  buildCustomerSnapshot,
  buildSellerSnapshot,
  buildInvoiceLineItemSnapshots,
  buildTotalsSnapshot,
  assertAtHighValueBusinessRecipientUid,
  AT_RECIPIENT_UID_REQUIRED_CODE,
  draftRecipientUidThreshold,
  computeInvoiceDates,
  resolveInvoicePaymentTermsDays,
  resolveInvoiceLineAllocations,
  resolveLineAllocation,
} from './invoice-snapshot-v2.helpers.js';
import {
  CustomerType,
  DiscountType,
  InvoiceTaxMode,
  Prisma,
} from '@prisma/client';
import { INVOICE_BRANDED_TEMPLATE_VERSION } from './invoice-snapshot-v2.js';
import { FIXED_SOURCE_CATEGORY_KEYS } from '../finance/accounting-profile/accounting-profile.types.js';

describe('invoice-snapshot-v2.helpers', () => {
  describe('collectCustomerMissingFields', () => {
    it('returns empty array when all required fields are present for INDIVIDUAL customer', () => {
      const customer = {
        type: CustomerType.PRIVATE,
        first_name: 'Max',
        last_name: 'Mustermann',
        address_street: 'Musterstraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
      };

      expect(collectCustomerMissingFields(customer)).toEqual([]);
    });

    it('returns empty array when all required fields are present for COMPANY customer', () => {
      const customer = {
        type: CustomerType.COMPANY,
        company_name: 'ACME Corp',
        first_name: 'Max',
        last_name: 'Mustermann',
        address_street: 'Musterstraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
      };

      expect(collectCustomerMissingFields(customer)).toEqual([]);
    });

    it('returns missing fields when partial fields are missing', () => {
      const customer = {
        type: CustomerType.PRIVATE,
        first_name: 'Max',
        last_name: 'Mustermann',
        address_street: '',
        address_zip: '   ',
        address_city: 'Wien',
        address_country: 'AT',
      };

      expect(collectCustomerMissingFields(customer)).toEqual([
        'address_street',
        'address_zip',
      ]);
    });

    it('does not require a contact person of a company (AUT-2994)', () => {
      expect(
        collectCustomerMissingFields({
          type: CustomerType.COMPANY,
          company_name: 'Muster GmbH',
          first_name: '',
          last_name: '',
          address_street: 'Hauptstrasse 1',
          address_zip: '1010',
          address_city: 'Wien',
          address_country: 'AT',
        }),
      ).toEqual([]);
    });

    it('returns missing company_name when COMPANY customer lacks company_name', () => {
      const customer = {
        type: CustomerType.COMPANY,
        company_name: '',
        first_name: 'Max',
        last_name: 'Mustermann',
        address_street: 'Musterstraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
      };

      expect(collectCustomerMissingFields(customer)).toEqual(['company_name']);
    });

    it('returns all required individual fields for a completely empty customer object', () => {
      expect(collectCustomerMissingFields({})).toEqual([
        'first_name',
        'last_name',
        'address_street',
        'address_zip',
        'address_city',
        'address_country',
      ]);
    });

    it('returns customer when customer is null or undefined', () => {
      expect(collectCustomerMissingFields(null)).toEqual(['customer']);
      expect(collectCustomerMissingFields(undefined)).toEqual(['customer']);
    });
  });

  describe('draftRecipientUidThreshold', () => {
    it('names the threshold only for a draft of an AT seller', () => {
      expect(draftRecipientUidThreshold('DRAFT', 'AT')).toEqual({
        recipient_uid_threshold_gross: '10000.00',
      });
      expect(draftRecipientUidThreshold('DRAFT', 'DE')).toEqual({});
      expect(draftRecipientUidThreshold('DRAFT', null)).toEqual({});
      expect(draftRecipientUidThreshold('FINALIZED', 'AT')).toEqual({});
    });
  });

  describe('assertAtHighValueBusinessRecipientUid', () => {
    const atSeller = { country_iso: 'AT' as const };
    const atCompanyCustomer = {
      type: CustomerType.COMPANY,
      address_country: 'AT',
      vat_id: null,
      company_name: 'ACME GmbH',
      first_name: 'Max',
      last_name: 'Mustermann',
      address_street: 'Str 1',
      address_zip: '1010',
      address_city: 'Wien',
    };

    it('requires customer UID above EUR 10,000 for AT seller B2B', () => {
      expect(() =>
        assertAtHighValueBusinessRecipientUid({
          seller: atSeller,
          customer: atCompanyCustomer as never,
          totalGross: '10000.01',
        }),
      ).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({
            code: AT_RECIPIENT_UID_REQUIRED_CODE,
            missingFields: ['vat_id'],
          }),
        }),
      );
    });

    it('allows gross total at EUR 10,000.00', () => {
      expect(() =>
        assertAtHighValueBusinessRecipientUid({
          seller: atSeller,
          customer: atCompanyCustomer as never,
          totalGross: '10000.00',
        }),
      ).not.toThrow();
    });

    it('allows AT B2B with UID present above threshold', () => {
      expect(() =>
        assertAtHighValueBusinessRecipientUid({
          seller: atSeller,
          customer: { ...atCompanyCustomer, vat_id: 'ATU12345678' } as never,
          totalGross: '50000.00',
        }),
      ).not.toThrow();
    });

    it('does not apply to B2C recipients', () => {
      expect(() =>
        assertAtHighValueBusinessRecipientUid({
          seller: atSeller,
          customer: {
            ...atCompanyCustomer,
            type: CustomerType.PRIVATE,
          } as never,
          totalGross: '50000.00',
        }),
      ).not.toThrow();
    });

    it('does not apply when seller is not AT', () => {
      expect(() =>
        assertAtHighValueBusinessRecipientUid({
          seller: { country_iso: 'DE' },
          customer: atCompanyCustomer as never,
          totalGross: '50000.00',
        }),
      ).not.toThrow();
    });

    it('requires UID for non-AT business recipients when AT seller exceeds threshold', () => {
      expect(() =>
        assertAtHighValueBusinessRecipientUid({
          seller: atSeller,
          customer: {
            ...atCompanyCustomer,
            address_country: 'DE',
            vat_id: null,
          } as never,
          totalGross: '10000.01',
        }),
      ).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({
            code: AT_RECIPIENT_UID_REQUIRED_CODE,
            missingFields: ['vat_id'],
          }),
        }),
      );
    });
  });

  describe('branding predicates', () => {
    it('isMissingBrandingConfig detects missing config or missing legal entity', () => {
      expect(isMissingBrandingConfig(null)).toBe(true);
      expect(isMissingBrandingConfig({ id: '' })).toBe(true);
      expect(isMissingBrandingConfig({ id: 'le-1' }, null)).toBe(false);
      expect(
        isMissingBrandingConfig({ id: 'le-1' }, { profile_id: 'prof-1' }),
      ).toBe(false);
    });

    it('matchesBrandingVersion compares template versions', () => {
      expect(
        matchesBrandingVersion(
          INVOICE_BRANDED_TEMPLATE_VERSION,
          INVOICE_BRANDED_TEMPLATE_VERSION,
        ),
      ).toBe(true);
      expect(
        matchesBrandingVersion('legacy-v1', INVOICE_BRANDED_TEMPLATE_VERSION),
      ).toBe(false);
      expect(
        matchesBrandingVersion(null, INVOICE_BRANDED_TEMPLATE_VERSION),
      ).toBe(false);
    });

    it('isValidBrandLogoAsset validates asset candidate fields', () => {
      const validAsset = {
        id: 'asset-1',
        bucket: 'bucket-a',
        object_key: 'logo.png',
        object_generation: '12345',
        sha256: 'abcdef',
        detected_mime_type: 'image/png',
        pixel_width: 200,
        pixel_height: 100,
      };

      expect(isValidBrandLogoAsset(validAsset)).toBe(true);
      expect(isValidBrandLogoAsset(null)).toBe(false);
      expect(isValidBrandLogoAsset({ ...validAsset, bucket: null })).toBe(
        false,
      );
      expect(isValidBrandLogoAsset({ ...validAsset, object_key: '' })).toBe(
        false,
      );
      expect(
        isValidBrandLogoAsset({ ...validAsset, object_generation: null }),
      ).toBe(false);
      expect(isValidBrandLogoAsset({ ...validAsset, sha256: '' })).toBe(false);
      expect(
        isValidBrandLogoAsset({
          ...validAsset,
          detected_mime_type: 'image/jpeg',
        }),
      ).toBe(false);
      expect(isValidBrandLogoAsset({ ...validAsset, pixel_width: 0 })).toBe(
        false,
      );
      expect(isValidBrandLogoAsset({ ...validAsset, pixel_height: null })).toBe(
        false,
      );
    });
  });

  describe('resolveBrandingSnapshot', () => {
    it('throws SELLER_IDENTITY_INCOMPLETE when legalEntityId is missing', async () => {
      const tx = {} as never;
      await expect(
        resolveBrandingSnapshot(tx, 'tenant-1', '', new Date()),
      ).rejects.toThrow(
        expect.objectContaining({
          response: expect.objectContaining({
            code: 'SELLER_IDENTITY_INCOMPLETE',
          }),
        }),
      );
    });

    it('returns default branding snapshot when no profile exists', async () => {
      const tx = {
        documentBrandProfile: { findFirst: vi.fn().mockResolvedValue(null) },
      };
      const now = new Date('2026-09-30T10:00:00Z');

      const branding = await resolveBrandingSnapshot(
        tx as never,
        'tenant-1',
        'le-1',
        now,
      );

      expect(branding).toMatchObject({
        schema_version: 1,
        profile_id: null,
        profile_revision: 0,
        preset_id: 'standard-v1',
        renderer_version: INVOICE_BRANDED_TEMPLATE_VERSION,
        font_id: 'acp-sans-v1',
        logo: null,
        resolved_at: now.toISOString(),
      });
      expect(tx.documentBrandProfile.findFirst).toHaveBeenCalledWith({
        where: { tenant_id: 'tenant-1', legal_entity_id: 'le-1' },
        select: {
          id: true,
          active_revision: true,
          active_theme: true,
          active_logo_asset_id: true,
        },
      });
    });

    it('fills footer placeholders from the legal entity and freezes the result', async () => {
      const entity = {
        name: 'Example GmbH',
        address_street: 'Neue Straße 5',
        address_line2: null,
        address_zip: '4020',
        address_city: 'Linz',
        vat_id: 'ATU12345678',
      };
      const tx = {
        documentBrandProfile: {
          findFirst: vi.fn().mockResolvedValue({
            id: 'profile-1',
            active_revision: 1,
            active_logo_asset_id: null,
            active_theme: {
              ...DEFAULT_DOCUMENT_BRAND_THEME,
              footerText: '{firma} · {anschrift} · UID {uid}',
            },
          }),
        },
        legalEntity: {
          findFirstOrThrow: vi.fn().mockImplementation(() => ({ ...entity })),
        },
      };

      const issued = await resolveBrandingSnapshot(
        tx as never,
        'tenant-1',
        'le-1',
        new Date(),
      );
      entity.address_street = 'Spätere Gasse 1';

      expect(issued.tokens.footer_text).toBe(
        'Example GmbH · Neue Straße 5, 4020 Linz · UID ATU12345678',
      );
      expect(tx.legalEntity.findFirstOrThrow).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'le-1', tenant_id: 'tenant-1' },
        }),
      );
    });

    it('resolves custom branding with ready logo asset', async () => {
      const logoAssetId = '3b825bc1-dcc9-4f2e-91fc-1b9905e6ba2e';
      const profile = {
        id: '8f507f3d-40e1-47c9-a451-73a2682c8b17',
        active_revision: 3,
        active_logo_asset_id: logoAssetId,
        active_theme: {
          schemaVersion: 1,
          presetId: 'standard-v1',
          logoAssetId,
          primaryColor: '#334155',
          secondaryColor: '#E5E7EB',
          fontId: 'acp-sans-v1',
          headerBand: 'primary',
          footerBand: 'secondary',
          headerText: 'Company Header',
          footerText: 'Company Footer',
        },
      };
      const asset = {
        id: logoAssetId,
        bucket: 'brand-bucket',
        object_key: 'logo.png',
        object_generation: 'gen-1',
        sha256: 'sha-1',
        detected_mime_type: 'image/png',
        pixel_width: 400,
        pixel_height: 150,
      };

      const tx = {
        documentBrandProfile: {
          findFirst: vi.fn().mockResolvedValue(profile),
        },
        $queryRaw: vi.fn().mockResolvedValue([{ id: logoAssetId }]),
        documentBrandAsset: { findFirst: vi.fn().mockResolvedValue(asset) },
      };
      const now = new Date('2026-09-30T10:00:00Z');

      const branding = await resolveBrandingSnapshot(
        tx as never,
        'tenant-1',
        'le-1',
        now,
      );

      expect(branding.profile_id).toBe('8f507f3d-40e1-47c9-a451-73a2682c8b17');
      expect(branding.profile_revision).toBe(3);
      expect(branding.tokens.primary_color).toBe('#334155');
      expect(branding.logo).toEqual({
        asset_id: logoAssetId,
        bucket: 'brand-bucket',
        key: 'logo.png',
        generation: 'gen-1',
        sha256: 'sha-1',
        mime_type: 'image/png',
        width: 400,
        height: 150,
      });
    });

    it('reads the logo without a row lock when lockLogo is false, and gets the same snapshot', async () => {
      const logoAssetId = '3b825bc1-dcc9-4f2e-91fc-1b9905e6ba2e';
      const profile = {
        id: '8f507f3d-40e1-47c9-a451-73a2682c8b17',
        active_revision: 3,
        active_logo_asset_id: logoAssetId,
        active_theme: {
          schemaVersion: 1,
          presetId: 'standard-v1',
          logoAssetId,
          primaryColor: '#334155',
          secondaryColor: '#E5E7EB',
          fontId: 'acp-sans-v1',
          headerBand: 'primary',
          footerBand: 'secondary',
          headerText: 'Company Header',
          footerText: 'Company Footer',
        },
      };
      const asset = {
        id: logoAssetId,
        bucket: 'brand-bucket',
        object_key: 'logo.png',
        object_generation: 'gen-1',
        sha256: 'sha-1',
        detected_mime_type: 'image/png',
        pixel_width: 400,
        pixel_height: 150,
      };
      const now = new Date('2026-09-30T10:00:00Z');
      const lockingTx = {
        documentBrandProfile: {
          findFirst: vi.fn().mockResolvedValue(profile),
        },
        $queryRaw: vi.fn().mockResolvedValue([{ id: logoAssetId }]),
        documentBrandAsset: { findFirst: vi.fn().mockResolvedValue(asset) },
      };
      const readOnlyTx = {
        documentBrandProfile: {
          findFirst: vi.fn().mockResolvedValue(profile),
        },
        $queryRaw: vi.fn(),
        documentBrandAsset: { findFirst: vi.fn().mockResolvedValue(asset) },
      };

      const locked = await resolveBrandingSnapshot(
        lockingTx as never,
        'tenant-1',
        'le-1',
        now,
      );
      const readOnly = await resolveBrandingSnapshot(
        readOnlyTx as never,
        'tenant-1',
        'le-1',
        now,
        { lockLogo: false },
      );

      expect(readOnly).toEqual(locked);
      expect(lockingTx.$queryRaw).toHaveBeenCalledTimes(1);
      expect(readOnlyTx.$queryRaw).not.toHaveBeenCalled();
    });

    it('reports a missing logo without a row lock the same way as with one', async () => {
      const logoAssetId = '3b825bc1-dcc9-4f2e-91fc-1b9905e6ba2e';
      const profile = {
        id: '8f507f3d-40e1-47c9-a451-73a2682c8b17',
        active_revision: 3,
        active_logo_asset_id: logoAssetId,
        active_theme: {
          schemaVersion: 1,
          presetId: 'standard-v1',
          logoAssetId,
          primaryColor: '#334155',
          secondaryColor: '#E5E7EB',
          fontId: 'acp-sans-v1',
          headerBand: 'primary',
          footerBand: 'secondary',
          headerText: 'Company Header',
          footerText: 'Company Footer',
        },
      };
      const readOnlyTx = {
        documentBrandProfile: {
          findFirst: vi.fn().mockResolvedValue(profile),
        },
        $queryRaw: vi.fn(),
        documentBrandAsset: { findFirst: vi.fn().mockResolvedValue(null) },
      };

      await expect(
        resolveBrandingSnapshot(
          readOnlyTx as never,
          'tenant-1',
          'le-1',
          new Date(),
          { lockLogo: false },
        ),
      ).rejects.toThrow(
        expect.objectContaining({
          response: expect.objectContaining({
            code: 'BRAND_RENDER_INPUT_UNAVAILABLE',
          }),
        }),
      );
      expect(readOnlyTx.$queryRaw).not.toHaveBeenCalled();
    });
  });

  describe('sub-builders', () => {
    it('buildCustomerSnapshot builds customer snapshot', () => {
      const customer = {
        type: CustomerType.PRIVATE,
        company_name: null,
        first_name: 'Anna',
        last_name: 'Schmidt',
        email: 'anna@example.com',
        phone: '+43123456',
        vat_id: 'ATU99999999',
        address_street: 'Ring 1',
        address_city: 'Graz',
        address_zip: '8010',
        address_country: 'AT',
      };

      expect(buildCustomerSnapshot(customer)).toEqual(customer);
    });

    it('buildSellerSnapshot builds seller snapshot', () => {
      const seller = {
        name: 'Auto Werkstatt GmbH',
        country_iso: 'AT' as const,
        address_street: 'Werkstraße 5',
        address_line2: 'Tor 2',
        address_zip: '1020',
        address_city: 'Wien',
        tax_number: '123/4567',
        vat_id: 'ATU12345678',
        iban: 'AT123456789012345678',
        bic: 'BKAUATWW',
        bank_name: 'Bank Austria',
        email: 'office@werkstatt.at',
        phone: '+431987654',
        registration_number: 'FN 123456 a',
        registration_court: 'Handelsgericht Wien',
        representatives: 'Johann Schmidt',
      };

      expect(buildSellerSnapshot(seller)).toEqual(seller);
    });

    it('buildInvoiceLineItemSnapshots creates items with standard tax calculation', () => {
      const lines = [
        {
          id: 'line-1',
          description: 'Oil filter',
          quantity: new Prisma.Decimal(2),
          unitPrice: new Prisma.Decimal(15),
          taxRate: new Prisma.Decimal(20),
          lineDiscountType: null,
          lineDiscountValue: null,
          revenueGroupName: 'Parts',
          accountingAllocation: {
            profileCode: 'ACP-DATEV-DE-EUR-1',
            profileVersion: 1,
            sourceCategoryKey: 'parts',
            debtorAccount: '1000',
            buKey: null,
            countryIso: 'AT' as const,
            currency: 'EUR' as const,
            sourceCategoryLabel: 'Parts',
            taxMode: 'STANDARD' as const,
            taxRate: '20.00',
            revenueAccount: '8400',
            taxTreatment: 'automatic' as const,
          },
        },
      ];

      const items = buildInvoiceLineItemSnapshots(lines);

      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({
        id: 'line-1',
        description: 'Oil filter',
        quantity: '2.000',
        unit_price: '15.00',
        tax_rate: '20.00',
        net: '30.00',
        tax: '6.00',
        gross: '36.00',
        revenue_group_name: 'Parts',
      });
    });

    it('buildTotalsSnapshot aggregates net, tax, gross and tax breakdown', () => {
      const items = [
        { net: '100.00', tax: '20.00', gross: '120.00', tax_rate: '20.00' },
        { net: '50.00', tax: '5.00', gross: '55.00', tax_rate: '10.00' },
      ];

      const totals = buildTotalsSnapshot(items);

      expect(totals.total_net).toBe('150.00');
      expect(totals.total_tax).toBe('25.00');
      expect(totals.total_gross).toBe('175.00');
      expect(totals.tax_breakdown).toEqual([
        { rate: '10.00', net: '50.00', tax: '5.00', gross: '55.00' },
        { rate: '20.00', net: '100.00', tax: '20.00', gross: '120.00' },
      ]);
    });

    it('AUT-1087: buildTotalsSnapshot computes tax per rate on summed net rather than summing line tax', () => {
      const items = [
        { net: '10.02', tax: '2.00', gross: '12.02', tax_rate: '20.00' },
        { net: '10.02', tax: '2.00', gross: '12.02', tax_rate: '20.00' },
        { net: '10.02', tax: '2.00', gross: '12.02', tax_rate: '20.00' },
      ];

      const totals = buildTotalsSnapshot(items);

      expect(totals.total_net).toBe('30.06');
      expect(totals.total_tax).toBe('6.01');
      expect(totals.total_gross).toBe('36.07');
      expect(totals.tax_breakdown).toEqual([
        { rate: '20.00', net: '30.06', tax: '6.01', gross: '36.07' },
      ]);
    });

    it('buildTotalsSnapshot handles MARGIN_SCHEME mode', () => {
      const items = [
        { net: '5000.00', tax: '0.00', gross: '5000.00', tax_rate: '0.00' },
      ];

      const totals = buildTotalsSnapshot(items, {
        taxMode: InvoiceTaxMode.MARGIN_SCHEME,
        marginTotalGross: '5000.00',
      });

      expect(totals.total_net).toBe('5000.00');
      expect(totals.total_tax).toBe('0.00');
      expect(totals.total_gross).toBe('5000.00');
      expect(totals.tax_breakdown).toEqual([]);
    });
  });

  describe('computeInvoiceDates', () => {
    it('adds paymentDays on the Europe/Vienna calendar across DST fall-back', () => {
      // 2026-10-25 00:30 CEST (UTC+2) = 2026-10-24T22:30:00.000Z; +14 Vienna days = 2026-11-08 (CET, UTC+1)
      const { dueDate } = computeInvoiceDates(
        {
          date: new Date('2026-10-24T22:30:00.000Z'),
          supply_date_from: null,
          supply_date_to: null,
        },
        14,
      );
      const viennaDueDay = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Vienna',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(dueDate);
      expect(viennaDueDay).toBe('2026-11-08');
    });

    it('keeps a due date set by hand when issuing', () => {
      const { dueDate } = computeInvoiceDates(
        {
          date: new Date('2026-12-14T12:00:00.000Z'),
          supply_date_from: null,
          supply_date_to: null,
          due_date: new Date('2026-12-20T12:00:00.000Z'),
          due_date_manual: true,
        },
        14,
      );
      expect(dueDate.toISOString()).toBe('2026-12-20T12:00:00.000Z');
    });

    it('refuses to issue with a due date before the invoice date', () => {
      expect(() =>
        computeInvoiceDates(
          {
            date: new Date('2026-12-14T12:00:00.000Z'),
            supply_date_from: null,
            supply_date_to: null,
            due_date: new Date('2026-12-01T12:00:00.000Z'),
            due_date_manual: true,
          },
          14,
        ),
      ).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({
            code: 'INVOICE_DUE_BEFORE_INVOICE_DATE',
          }),
        }),
      );
    });

    it('normalizes default supplyFrom and supplyTo to noon UTC of the Vienna calendar day', () => {
      // 2027-01-01 00:30 CET (UTC+1) = 2026-12-31T23:30:00.000Z
      const { supplyFrom, supplyTo, dueDate } = computeInvoiceDates(
        {
          date: new Date('2026-12-31T23:30:00.000Z'),
          supply_date_from: null,
          supply_date_to: null,
        },
        14,
        'Europe/Vienna',
      );
      expect(supplyFrom.toISOString()).toBe('2027-01-01T12:00:00.000Z');
      expect(supplyTo.toISOString()).toBe('2027-01-01T12:00:00.000Z');
      expect(dueDate.toISOString()).toBe('2027-01-15T12:00:00.000Z');
    });

    it.each([
      [
        'a stored period',
        '2026-08-28',
        '2026-09-02',
        '2026-08-28',
        '2026-09-02',
      ],
      ['a stored single date', '2026-08-28', null, '2026-08-28', '2026-08-28'],
    ])(
      'keeps %s from the draft instead of the invoice date (AUT-1609)',
      (_label, from, to, expectedFrom, expectedTo) => {
        const { supplyFrom, supplyTo } = computeInvoiceDates(
          {
            date: new Date('2026-09-21T10:00:00.000Z'),
            supply_date_from: new Date(`${from}T00:00:00.000Z`),
            supply_date_to: to ? new Date(`${to}T00:00:00.000Z`) : null,
          },
          14,
          'Europe/Vienna',
        );
        expect(supplyFrom.toISOString().slice(0, 10)).toBe(expectedFrom);
        expect(supplyTo.toISOString().slice(0, 10)).toBe(expectedTo);
      },
    );

    it('due date is invoice Vienna day + 14 when the customer has no terms and the legal entity has 14', () => {
      const invoiceDate = new Date('2026-09-01T10:00:00.000Z');
      const paymentDays = resolveInvoicePaymentTermsDays(
        { payment_terms_days: null },
        { payment_terms_days: 14 },
      );
      const { dueDate } = computeInvoiceDates(
        { date: invoiceDate, supply_date_from: null, supply_date_to: null },
        paymentDays,
        'Europe/Vienna',
      );
      expect(dueDate.toISOString()).toBe('2026-09-15T12:00:00.000Z');
    });

    it('allows explicit 0 paymentDays so dueDate equals the invoice Vienna calendar day', () => {
      const { dueDate } = computeInvoiceDates(
        {
          date: new Date('2026-09-20T10:00:00.000Z'),
          supply_date_from: null,
          supply_date_to: null,
        },
        0,
        'Europe/Vienna',
      );
      expect(dueDate.toISOString()).toBe('2026-09-20T12:00:00.000Z');
    });

    it.each([null, undefined, -1])(
      'throws 422 INVOICE_PAYMENT_TERMS_MISSING instead of falling back to 0 when paymentDays is %s',
      (invalidDays) => {
        expect(() =>
          computeInvoiceDates(
            {
              date: new Date('2026-09-20T10:00:00.000Z'),
              supply_date_from: null,
              supply_date_to: null,
            },
            invalidDays as number,
            'Europe/Vienna',
          ),
        ).toThrow('Payment terms days must be configured');
      },
    );
  });

  describe('resolveInvoicePaymentTermsDays', () => {
    it.each([
      {
        label: 'legal entity 14 when customer has none',
        customerDays: null,
        sellerDays: 14,
        expected: 14,
      },
      {
        label: 'customer 30 overriding legal entity 14',
        customerDays: 30,
        sellerDays: 14,
        expected: 30,
      },
      {
        label: 'explicit 0 on customer overriding legal entity 14',
        customerDays: 0,
        sellerDays: 14,
        expected: 0,
      },
      {
        label: 'explicit 0 on legal entity when customer has none',
        customerDays: null,
        sellerDays: 0,
        expected: 0,
      },
    ])('resolves $label', ({ customerDays, sellerDays, expected }) => {
      expect(
        resolveInvoicePaymentTermsDays(
          { payment_terms_days: customerDays },
          { payment_terms_days: sellerDays },
        ),
      ).toBe(expected);
    });

    it('is 0 days for a customer who pays immediately, whatever days are stored (AUT-4520)', () => {
      expect(
        resolveInvoicePaymentTermsDays(
          { payment_terms_days: 30, payment_mode: 'IMMEDIATE' },
          { payment_terms_days: 14 },
        ),
      ).toBe(0);
    });

    it('throws 422 INVOICE_PAYMENT_TERMS_MISSING when neither customer nor legal entity has payment terms', () => {
      let caught: unknown;
      try {
        resolveInvoicePaymentTermsDays(
          { payment_terms_days: null },
          { payment_terms_days: null },
        );
      } catch (error) {
        caught = error;
      }

      expect(caught).toBeInstanceOf(UnprocessableEntityException);
      expect(
        (caught as UnprocessableEntityException).getResponse(),
      ).toMatchObject({
        code: 'INVOICE_PAYMENT_TERMS_MISSING',
      });
    });
  });
  describe('resolveInvoiceLineAllocations', () => {
    it('AUT-2376: names the line and tax rate when the accounting mapping is missing', async () => {
      const tx = {
        catalogItem: { findMany: vi.fn().mockResolvedValue([]) },
      } as unknown as Prisma.TransactionClient;
      const invoice = {
        tax_mode: InvoiceTaxMode.STANDARD,
        workshop_order_id: null,
        items: [
          {
            id: 'line-1',
            description: 'BP-1044-AUD',
            catalog_item_id: null,
            revenue_group_name: null,
            tax_rate: new Prisma.Decimal(0),
          },
        ],
      };
      const profile = { mapping_rules: [], default_debtor_account: '2000' };
      const seller = { country_iso: 'AT' };

      const error = await resolveInvoiceLineAllocations(
        tx,
        'tenant-1',
        invoice as never,
        seller as never,
        profile as never,
      ).then(
        () => null,
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect(
        (error as UnprocessableEntityException).getResponse(),
      ).toMatchObject({
        code: 'ACCOUNTING_MAPPING_INCOMPLETE',
        lineNumber: '1',
        taxRate: '0.00',
      });
    });

    describe('AUT-4866: a line of a tax-free invoice has no account', () => {
      const refusalFor = async (
        taxCase: string,
        defaultDebtorAccount: string | null,
      ): Promise<unknown> => {
        const tx = {
          catalogItem: { findMany: vi.fn().mockResolvedValue([]) },
        } as unknown as Prisma.TransactionClient;
        const invoice = {
          tax_mode: InvoiceTaxMode.STANDARD,
          tax_case: taxCase,
          workshop_order_id: null,
          items: [{ id: 'line-1', tax_rate: new Prisma.Decimal(0) }],
        };
        const profile = {
          mapping_rules: [],
          default_debtor_account: defaultDebtorAccount,
        };
        const error: unknown = await resolveInvoiceLineAllocations(
          tx,
          'tenant-1',
          invoice as never,
          { id: 'le-1', country_iso: 'DE' } as never,
          profile as never,
        ).then(
          () => null,
          (e: unknown) => e,
        );
        return (error as UnprocessableEntityException).getResponse();
      };

      it('names the tax case and the legal entity whose profile lacks the row', async () => {
        expect(await refusalFor('REVERSE_CHARGE', '1400')).toMatchObject({
          code: 'ACCOUNTING_MAPPING_INCOMPLETE',
          taxCase: 'REVERSE_CHARGE',
          legalEntityId: 'le-1',
        });
      });

      it('names no tax case when the debtor account is what is missing', async () => {
        expect(await refusalFor('REVERSE_CHARGE', null)).not.toHaveProperty(
          'taxCase',
        );
      });

      it('names no tax case for a domestic invoice', async () => {
        expect(await refusalFor('DOMESTIC', '1400')).not.toHaveProperty(
          'taxCase',
        );
      });
    });
  });

  describe('resolveLineAllocation revenue accounts (AUT-2595)', () => {
    const rule = (key: string, account: string) => ({
      sourceCategoryKey: key,
      sourceCategoryLabel: key,
      taxMode: 'STANDARD',
      taxRate: '20.00',
      revenueAccount: account,
      taxTreatment: 'automatic',
    });
    const profile = {
      default_debtor_account: '2000',
      mapping_rules: [
        rule(FIXED_SOURCE_CATEGORY_KEYS.LABOR, '8500'),
        rule(FIXED_SOURCE_CATEGORY_KEYS.MANUAL_LINE, '8900'),
        rule('revenue_group:7', '8510'),
      ],
    };
    const allocate = (
      item: Record<string, unknown>,
      workshopLineType: string | null,
    ) =>
      resolveLineAllocation({
        invoice: {
          tax_mode: InvoiceTaxMode.STANDARD,
          workshop_order_id: 'wo-1',
        } as never,
        item: {
          catalog_item_id: null,
          revenue_group_id: null,
          revenue_group_name: null,
          tax_rate: new Prisma.Decimal(20),
          ...item,
        } as never,
        profile: profile as never,
        seller: { country_iso: 'AT' } as never,
        catalogItem: null,
        workshopLineType,
      });

    it('a labor line with a labor default uses the mapping of that group', () => {
      expect(
        allocate(
          { revenue_group_id: 7, revenue_group_name: 'Arbeit 20%' },
          'LABOR',
        )?.revenueAccount,
      ).toBe('8510');
    });

    it('a labor line without a default keeps the labor account', () => {
      expect(allocate({}, 'LABOR')?.revenueAccount).toBe('8500');
    });

    it('a fee line without a default stays a manual line, not labor', () => {
      expect(allocate({}, 'FEE')?.revenueAccount).toBe('8900');
    });

    it('a legacy labor line with the old fixed name keeps the labor account', () => {
      expect(
        allocate({ revenue_group_name: 'Labor / workshop services' }, 'LABOR')
          ?.revenueAccount,
      ).toBe('8500');
    });
  });
});
