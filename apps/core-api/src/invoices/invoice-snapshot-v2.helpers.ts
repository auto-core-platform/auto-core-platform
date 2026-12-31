import { pickSalutationSnapshot } from '../customer/customer-salutation.js';
import { DEPOSIT_LINE_KINDS } from './core-lines.js';
import {
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  CustomerType,
  type CustomerSalutation,
  DiscountType,
  InvoiceItemNonRevenue,
  InvoiceLineKind,
  InvoiceStatus,
  InvoiceTaxCase,
  InvoiceTaxMode,
  Prisma,
  type Customer,
  type Invoice,
  type InvoiceItem,
  type LegalEntity,
  type LegalEntityAccountingProfile,
} from '@prisma/client';
import {
  DEFAULT_DOCUMENT_BRAND_THEME,
  validateDocumentBrandTheme,
} from '../document-branding/theme-v1.js';
import { printedFooterText } from '../document-branding/printed-footer-text.js';
import { computeSellerReadiness } from '../site/legal-entity-readiness.js';
import {
  novaAllocation,
  passThroughAllocation,
} from '../finance/accounting-profile/pass-through-allocation.js';
import {
  resolveAccountingAllocation,
  type AccountingLineResolutionInput,
} from '../finance/accounting-profile/accounting-profile.resolver.js';
import {
  FIXED_SOURCE_CATEGORY_KEYS,
  TAX_CASE_CATEGORY_LABELS,
  taxCaseSourceCategoryKey,
  type AccountingTaxMode,
  type ResolvedAccountingAllocation,
} from '../finance/accounting-profile/accounting-profile.types.js';
import {
  halfUpTax,
  INVOICE_BRANDED_TEMPLATE_VERSION,
  lineNetBeforeGlobalDiscount,
  type InvoiceSnapshotV2,
  type InvoiceSnapshotV2Branding,
  type InvoiceSnapshotV2Item,
  type InvoiceSnapshotV2Seller,
  type InvoiceSnapshotV2TaxBucket,
} from './invoice-snapshot-v2.js';
import {
  invoiceLineReferences,
  isQuantityReplacedByGoodwillSplit,
  loadSaleLineReferences,
  type InvoiceLineReferences,
  type SaleLineReference,
} from './invoice-document-references.helpers.js';
import type { ResolvedInvoiceOwnership } from './invoice-ownership.resolver.js';
import {
  addCalendarDays,
  calendarDateInTimeZone,
  DEFAULT_INVOICE_TIME_ZONE,
} from '../sales/helpers/invoice-number.helpers.js';
import { assertDueNotBeforeInvoiceDate } from '../sales/helpers/invoice-due-date.helpers.js';

export { halfUpTax };

export type DecimalLike = Prisma.Decimal | number | string;

export const toMoney = (value: DecimalLike): Prisma.Decimal =>
  value instanceof Prisma.Decimal ? value : new Prisma.Decimal(value);

export const moneyString = (value: Prisma.Decimal): string => value.toFixed(2);

export const quantityString = (value: Prisma.Decimal): string =>
  value.toFixed(3);

export type InvoiceCustomerSnapshot = InvoiceSnapshotV2['customer'];
export type InvoiceSellerSnapshot = InvoiceSnapshotV2Seller;
export type InvoiceLineItemSnapshot = InvoiceSnapshotV2Item;

export type InvoiceTotalsSnapshot = {
  total_net: string;
  total_tax: string;
  total_gross: string;
  tax_breakdown: InvoiceSnapshotV2TaxBucket[];
};

export type LineAllocationItemInput = {
  id: string;
  description: string;
  quantity: DecimalLike;
  unitPrice: DecimalLike;
  taxRate: DecimalLike;
  lineDiscountType?: DiscountType | null;
  lineDiscountValue?: DecimalLike | null;
  revenueGroupName?: string | null;
  accountingAllocation: ResolvedAccountingAllocation;
};

export type InvoiceSourceIdentity = Pick<
  Invoice,
  'sales_order_id' | 'workshop_order_id' | 'vehicle_sale_id'
> &
  Partial<Pick<Invoice, 'site_id' | 'legal_entity_id'>>;

export type InvoiceCommitmentContext = {
  tenantId: string;
  sourceIdentity: InvoiceSourceIdentity;
  authorizedSiteIds: string[];
  ownership: ResolvedInvoiceOwnership;
  /** AUT-3315: set while issuing; this day replaces the draft date. */
  issueDate?: Date;
};

type CustomerRequiredFieldDescriptor = {
  field: string;
  isMissing: (customer: Partial<Customer>) => boolean;
};

const REQUIRED_CUSTOMER_FIELDS: CustomerRequiredFieldDescriptor[] = [
  {
    field: 'company_name',
    isMissing: (c) =>
      c.type === CustomerType.COMPANY && !c.company_name?.trim(),
  },
  // A company is identified by its company name; a contact person is optional (AUT-2994).
  {
    field: 'first_name',
    isMissing: (c) => c.type !== CustomerType.COMPANY && !c.first_name?.trim(),
  },
  {
    field: 'last_name',
    isMissing: (c) => c.type !== CustomerType.COMPANY && !c.last_name?.trim(),
  },
  {
    field: 'address_street',
    isMissing: (c) => !c.address_street?.trim(),
  },
  {
    field: 'address_zip',
    isMissing: (c) => !c.address_zip?.trim(),
  },
  {
    field: 'address_city',
    isMissing: (c) => !c.address_city?.trim(),
  },
  {
    field: 'address_country',
    isMissing: (c) => !c.address_country?.trim(),
  },
];

export function collectCustomerMissingFields(
  customer: Partial<Customer> | null | undefined,
): string[] {
  if (!customer) {
    return ['customer'];
  }
  return REQUIRED_CUSTOMER_FIELDS.filter((descriptor) =>
    descriptor.isMissing(customer),
  ).map((descriptor) => descriptor.field);
}

export function isMissingBrandingConfig(
  legalEntity?: { id?: string | null } | null,
  customBranding?: { profile_id?: string | null; id?: string | null } | null,
): boolean {
  if (!legalEntity?.id) {
    return true;
  }
  return !customBranding?.profile_id && !customBranding?.id && false;
}

export function matchesBrandingVersion(
  templateVersion: string | null | undefined,
  currentVersion: string = INVOICE_BRANDED_TEMPLATE_VERSION,
): boolean {
  return Boolean(templateVersion && templateVersion === currentVersion);
}

export type BrandAssetCandidate = {
  id: string;
  bucket?: string | null;
  object_key?: string | null;
  object_generation?: string | null;
  sha256?: string | null;
  detected_mime_type?: string | null;
  pixel_width?: number | null;
  pixel_height?: number | null;
};

export function isValidBrandLogoAsset(
  asset: BrandAssetCandidate | null | undefined,
): asset is BrandAssetCandidate & {
  bucket: string;
  object_key: string;
  object_generation: string;
  sha256: string;
  detected_mime_type: 'image/png';
  pixel_width: number;
  pixel_height: number;
} {
  if (!asset) {
    return false;
  }
  if (!asset.bucket || !asset.object_key) {
    return false;
  }
  if (!asset.object_generation || !asset.sha256) {
    return false;
  }
  if (asset.detected_mime_type !== 'image/png') {
    return false;
  }
  return Boolean(asset.pixel_width && asset.pixel_height);
}

export function brandAssetUnavailable(): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'BRAND_RENDER_INPUT_UNAVAILABLE',
    message: 'Confirmed logo asset is unavailable.',
  });
}

export function brandDataInconsistent(): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'BRAND_RENDER_INPUT_UNAVAILABLE',
    message: 'Confirmed branding data is inconsistent.',
  });
}

async function resolveBrandLogo(
  tx: Prisma.TransactionClient,
  tenantId: string,
  legalEntityId: string,
  logoAssetId: string,
  lockAsset: boolean,
): Promise<NonNullable<InvoiceSnapshotV2Branding['logo']>> {
  if (lockAsset) {
    // eslint-disable-next-line no-restricted-syntax -- tenant/entity-scoped asset row lock serializes issuance with profile cleanup.
    const lockedAssets = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id
      FROM document_brand_assets
      WHERE id = ${logoAssetId}
        AND tenant_id = ${tenantId}
        AND legal_entity_id = ${legalEntityId}
      ORDER BY id
      FOR UPDATE
    `;
    if (lockedAssets.length !== 1) {
      throw brandAssetUnavailable();
    }
  }

  const asset = await tx.documentBrandAsset.findFirst({
    where: {
      id: logoAssetId,
      tenant_id: tenantId,
      legal_entity_id: legalEntityId,
      purpose: 'LOGO',
      state: 'READY',
    },
    select: {
      id: true,
      bucket: true,
      object_key: true,
      object_generation: true,
      sha256: true,
      detected_mime_type: true,
      pixel_width: true,
      pixel_height: true,
    },
  });

  if (!isValidBrandLogoAsset(asset)) {
    throw brandAssetUnavailable();
  }

  return {
    asset_id: asset.id,
    bucket: asset.bucket,
    key: asset.object_key,
    generation: asset.object_generation,
    sha256: asset.sha256,
    mime_type: 'image/png',
    width: asset.pixel_width,
    height: asset.pixel_height,
  };
}

export interface ResolveBrandingSnapshotOptions {
  /**
   * Issuance locks the logo asset row, so it serializes with profile cleanup.
   * Read-only callers pass `false`: the snapshot is the same, nothing is
   * written, and polling does not hold a row lock.
   */
  lockLogo?: boolean;
}

export async function resolveBrandingSnapshot(
  tx: Prisma.TransactionClient,
  tenantId: string,
  legalEntityId: string,
  resolvedAt: Date,
  options: ResolveBrandingSnapshotOptions = {},
): Promise<InvoiceSnapshotV2Branding> {
  if (!legalEntityId) {
    throw new UnprocessableEntityException({
      code: 'SELLER_IDENTITY_INCOMPLETE',
      message: 'Legal entity is required for branding resolution.',
      missingFields: ['legal_entity'],
    });
  }

  const profile = await tx.documentBrandProfile.findFirst({
    where: { tenant_id: tenantId, legal_entity_id: legalEntityId },
    select: {
      id: true,
      active_revision: true,
      active_theme: true,
      active_logo_asset_id: true,
    },
  });

  const theme = profile?.active_theme
    ? validateDocumentBrandTheme(profile.active_theme)
    : DEFAULT_DOCUMENT_BRAND_THEME;
  const logoAssetId = theme.logoAssetId;

  if (profile && profile.active_logo_asset_id !== logoAssetId) {
    throw brandDataInconsistent();
  }

  const logo = logoAssetId
    ? await resolveBrandLogo(
        tx,
        tenantId,
        legalEntityId,
        logoAssetId,
        options.lockLogo ?? true,
      )
    : null;

  return {
    schema_version: 1,
    profile_id: profile?.id ?? null,
    profile_revision: profile?.active_revision ?? 0,
    preset_id: theme.presetId,
    renderer_version: INVOICE_BRANDED_TEMPLATE_VERSION,
    font_id: theme.fontId,
    tokens: {
      primary_color: theme.primaryColor,
      secondary_color: theme.secondaryColor,
      header_band: theme.headerBand,
      footer_band: theme.footerBand,
      header_text: theme.headerText,
      footer_text: await printedFooterText(
        tx,
        tenantId,
        legalEntityId,
        theme.footerText,
      ),
    },
    logo,
    resolved_at: resolvedAt.toISOString(),
  };
}

export function buildCustomerSnapshot(customer: {
  type: CustomerType;
  company_name?: string | null;
  first_name: string;
  last_name: string;
  email?: string | null;
  phone?: string | null;
  vat_id?: string | null;
  address_street?: string | null;
  address_city?: string | null;
  address_zip?: string | null;
  address_country?: string | null;
  salutation?: CustomerSalutation | null;
  title?: string | null;
  title_suffix?: string | null;
}): InvoiceCustomerSnapshot {
  return {
    type: customer.type,
    company_name: customer.company_name ?? null,
    first_name: customer.first_name,
    last_name: customer.last_name,
    email: customer.email ?? null,
    phone: customer.phone ?? null,
    vat_id: customer.vat_id ?? null,
    address_street: customer.address_street ?? null,
    address_city: customer.address_city ?? null,
    address_zip: customer.address_zip ?? null,
    address_country: customer.address_country ?? null,
    ...pickSalutationSnapshot(customer),
  };
}

export function buildSellerSnapshot(seller: {
  name: string;
  country_iso: 'AT' | 'DE';
  address_street?: string | null;
  address_line2?: string | null;
  address_zip?: string | null;
  address_city?: string | null;
  tax_number?: string | null;
  vat_id?: string | null;
  iban?: string | null;
  bic?: string | null;
  bank_name?: string | null;
  email?: string | null;
  phone?: string | null;
  registration_number?: string | null;
  registration_court?: string | null;
  representatives?: string | null;
}): InvoiceSellerSnapshot {
  return {
    name: seller.name,
    country_iso: seller.country_iso,
    address_street: seller.address_street ?? '',
    address_line2: seller.address_line2 ?? null,
    address_zip: seller.address_zip ?? '',
    address_city: seller.address_city ?? '',
    tax_number: seller.tax_number ?? null,
    vat_id: seller.vat_id ?? null,
    iban: seller.iban ?? null,
    bic: seller.bic ?? null,
    bank_name: seller.bank_name ?? null,
    email: seller.email ?? null,
    phone: seller.phone ?? null,
    registration_number: seller.registration_number ?? null,
    registration_court: seller.registration_court ?? null,
    representatives: seller.representatives ?? null,
  };
}

export function buildInvoiceLineItemSnapshots(
  lines: LineAllocationItemInput[],
  netByLine?: Map<string, Prisma.Decimal>,
  taxMode: InvoiceTaxMode = InvoiceTaxMode.STANDARD,
): InvoiceLineItemSnapshot[] {
  return lines.map((line) => {
    const qty = toMoney(line.quantity);
    const unitPrice = toMoney(line.unitPrice);
    const taxRate = toMoney(line.taxRate);
    const net =
      netByLine?.get(line.id) ??
      lineNetBeforeGlobalDiscount({
        quantity: qty,
        unitPrice,
        lineDiscountType: line.lineDiscountType ?? null,
        lineDiscountValue:
          line.lineDiscountValue === null ||
          line.lineDiscountValue === undefined
            ? null
            : toMoney(line.lineDiscountValue),
      });

    const discountVal =
      line.lineDiscountValue === null || line.lineDiscountValue === undefined
        ? null
        : moneyString(toMoney(line.lineDiscountValue));

    if (taxMode === InvoiceTaxMode.MARGIN_SCHEME) {
      return {
        id: line.id,
        description: line.description,
        quantity: quantityString(qty),
        unit_price: moneyString(unitPrice),
        tax_rate: moneyString(taxRate),
        line_discount_type: line.lineDiscountType ?? null,
        line_discount_value: discountVal,
        net: moneyString(net),
        tax: '0.00',
        gross: moneyString(net),
        revenue_group_name: line.revenueGroupName ?? null,
        accounting_allocation: line.accountingAllocation,
      };
    }

    const tax = halfUpTax(net, taxRate);
    const gross = net.add(tax);
    return {
      id: line.id,
      description: line.description,
      quantity: quantityString(qty),
      unit_price: moneyString(unitPrice),
      tax_rate: moneyString(taxRate),
      line_discount_type: line.lineDiscountType ?? null,
      line_discount_value: discountVal,
      net: moneyString(net),
      tax: moneyString(tax),
      gross: moneyString(gross),
      revenue_group_name: line.revenueGroupName ?? null,
      accounting_allocation: line.accountingAllocation,
    };
  });
}

export function buildTaxBreakdown(
  items: Array<{
    taxRate?: DecimalLike;
    rate?: DecimalLike;
    tax_rate?: DecimalLike;
    net: DecimalLike;
    tax?: DecimalLike;
    gross?: DecimalLike;
  }>,
): InvoiceSnapshotV2TaxBucket[] {
  const netByRate = new Map<string, Prisma.Decimal>();

  for (const item of items) {
    const rawRate = item.taxRate ?? item.rate ?? item.tax_rate ?? '0.00';
    const rate = moneyString(toMoney(rawRate));
    netByRate.set(
      rate,
      (netByRate.get(rate) ?? new Prisma.Decimal(0)).add(toMoney(item.net)),
    );
  }

  return [...netByRate.entries()]
    .sort(([left], [right]) => toMoney(left).comparedTo(toMoney(right)))
    .map(([rate, net]) => {
      const tax = halfUpTax(net, toMoney(rate));
      return {
        rate,
        net: moneyString(net),
        tax: moneyString(tax),
        gross: moneyString(net.add(tax)),
      };
    });
}

export function buildTotalsSnapshot(
  items: Array<{
    net: DecimalLike;
    tax: DecimalLike;
    gross: DecimalLike;
    tax_rate?: DecimalLike;
    rate?: DecimalLike;
    taxRate?: DecimalLike;
  }>,
  options?: {
    taxMode?: InvoiceTaxMode;
    marginTotalGross?: DecimalLike;
  },
): InvoiceTotalsSnapshot {
  const isMarginScheme = options?.taxMode === InvoiceTaxMode.MARGIN_SCHEME;
  if (isMarginScheme) {
    const grossTotal = options?.marginTotalGross
      ? toMoney(options.marginTotalGross)
      : items.reduce(
          (sum, item) => sum.add(toMoney(item.gross)),
          new Prisma.Decimal(0),
        );
    return {
      total_net: moneyString(grossTotal),
      total_tax: '0.00',
      total_gross: moneyString(grossTotal),
      tax_breakdown: [],
    };
  }

  const taxBreakdown = buildTaxBreakdown(items);
  const totalNet = taxBreakdown.reduce(
    (sum, bucket) => sum.add(toMoney(bucket.net)),
    new Prisma.Decimal(0),
  );
  const totalTax = taxBreakdown.reduce(
    (sum, bucket) => sum.add(toMoney(bucket.tax)),
    new Prisma.Decimal(0),
  );
  const totalGross = totalNet.add(totalTax);

  return {
    total_net: moneyString(totalNet),
    total_tax: moneyString(totalTax),
    total_gross: moneyString(totalGross),
    tax_breakdown: taxBreakdown,
  };
}

export function assertBrandingWriterEnabled(): void {
  if (process.env.INVOICE_BRANDING_WRITER_ENABLED !== 'true') {
    throw new ServiceUnavailableException({
      code: 'INVOICE_BRANDING_WRITER_DISABLED',
      message:
        'Invoice commitment is temporarily unavailable while branded invoice issuance is disabled.',
    });
  }
}

export function assertSourceOwnershipMatchesIdentity(
  sourceIdentity: InvoiceSourceIdentity,
  sourceOwnership: ResolvedInvoiceOwnership,
): void {
  if (
    sourceIdentity.site_id &&
    sourceIdentity.site_id !== sourceOwnership.siteId
  ) {
    throw new BadRequestException(
      'Invoice site ownership does not match its source document.',
    );
  }
  if (
    sourceIdentity.legal_entity_id &&
    sourceIdentity.legal_entity_id !== sourceOwnership.legalEntityId
  ) {
    throw new BadRequestException(
      'Invoice legal entity does not match its source document site.',
    );
  }
}

export function assertOwnershipUnchanged(
  initial: ResolvedInvoiceOwnership,
  current: ResolvedInvoiceOwnership,
): void {
  if (
    current.siteId !== initial.siteId ||
    current.legalEntityId !== initial.legalEntityId
  ) {
    throw new ConflictException({
      code: 'INVOICE_SOURCE_OWNERSHIP_CHANGED',
      message: 'Invoice source ownership changed during commitment.',
    });
  }
}

function matchesCommitmentIdentity(
  context: InvoiceCommitmentContext,
  tenantId: string,
  invoice: InvoiceSourceIdentity,
): boolean {
  if (context.tenantId !== tenantId) {
    return false;
  }
  if (context.sourceIdentity.sales_order_id !== invoice.sales_order_id) {
    return false;
  }
  if (context.sourceIdentity.workshop_order_id !== invoice.workshop_order_id) {
    return false;
  }
  return context.sourceIdentity.vehicle_sale_id === invoice.vehicle_sale_id;
}

export function assertCommitmentContextMatches(
  tenantId: string,
  invoice: InvoiceSourceIdentity,
  context: InvoiceCommitmentContext,
): void {
  if (!matchesCommitmentIdentity(context, tenantId, invoice)) {
    throw new ConflictException({
      code: 'INVOICE_SOURCE_OWNERSHIP_CHANGED',
      message: 'Invoice source changed during commitment.',
    });
  }
}

export function assertSupportedTaxProfile(taxMode: InvoiceTaxMode): void {
  if (
    taxMode !== InvoiceTaxMode.STANDARD &&
    taxMode !== InvoiceTaxMode.MARGIN_SCHEME
  ) {
    throw new UnprocessableEntityException({
      code: 'UNSUPPORTED_TAX_PROFILE',
      message: 'Only STANDARD and MARGIN_SCHEME invoices are supported.',
      taxMode,
    });
  }
}

import {
  INVOICE_PAYMENT_TERMS_MISSING_CODE,
  resolveInvoicePaymentTermsDays,
} from './invoice-snapshot-v2.js';

export { resolveInvoicePaymentTermsDays };

export type PaymentTermsCustomer = Pick<Customer, 'payment_terms_days'> &
  Partial<Pick<Customer, 'payment_mode'>>;

export async function loadActiveSeller(
  tx: Prisma.TransactionClient,
  tenantId: string,
  legalEntityId: string,
): Promise<LegalEntity> {
  const seller = await tx.legalEntity.findFirst({
    where: {
      id: legalEntityId,
      tenant_id: tenantId,
      is_active: true,
    },
  });
  if (!seller) {
    throw new UnprocessableEntityException({
      code: 'SELLER_IDENTITY_INCOMPLETE',
      message: 'Seller legal entity is missing or inactive.',
      missingFields: ['legal_entity'],
    });
  }
  return seller;
}

/** Payment terms first: the readiness needs them too and would hide their own refusal. */
export function assertSellerReady(
  seller: LegalEntity,
  customer?: PaymentTermsCustomer,
): void {
  if (customer) {
    resolveInvoicePaymentTermsDays(customer, seller);
  }

  const sellerReadiness = computeSellerReadiness(seller);
  if (!sellerReadiness.isReady) {
    throw new UnprocessableEntityException({
      code: 'SELLER_IDENTITY_INCOMPLETE',
      message: 'Seller identity is incomplete for invoice issuance.',
      missingFields: sellerReadiness.missingFields,
    });
  }
}

export async function loadAndValidateSeller(
  tx: Prisma.TransactionClient,
  tenantId: string,
  legalEntityId: string,
  customer?: PaymentTermsCustomer,
): Promise<LegalEntity> {
  const seller = await loadActiveSeller(tx, tenantId, legalEntityId);
  assertSellerReady(seller, customer);
  return seller;
}

export function assertCustomerComplete(customer: Customer): void {
  const customerMissing = collectCustomerMissingFields(customer);
  if (customerMissing.length > 0) {
    throw new UnprocessableEntityException({
      code: 'CUSTOMER_IDENTITY_INCOMPLETE',
      message: 'Customer identity is incomplete for invoice issuance.',
      missingFields: customerMissing,
    });
  }
}

/** Gross total above which an AT seller requires business recipient UID at issuance (§ 11 UStG; accountant to confirm). */
export const AT_HIGH_VALUE_INVOICE_GROSS_THRESHOLD_EUR = new Prisma.Decimal(
  '10000.00',
);

export const AT_RECIPIENT_UID_REQUIRED_CODE = 'AT_RECIPIENT_UID_REQUIRED';

/** The gross above which this draft needs the recipient's UID, so the editor can say so before issuing. */
export function draftRecipientUidThreshold(
  status: InvoiceStatus,
  sellerCountry: string | null,
): { recipient_uid_threshold_gross?: string } {
  return status === InvoiceStatus.DRAFT && sellerCountry === 'AT'
    ? {
        recipient_uid_threshold_gross:
          AT_HIGH_VALUE_INVOICE_GROSS_THRESHOLD_EUR.toFixed(2),
      }
    : {};
}

export function assertAtHighValueBusinessRecipientUid(params: {
  seller: Pick<LegalEntity, 'country_iso'>;
  customer: Customer;
  totalGross: DecimalLike;
}): void {
  if (params.seller.country_iso !== 'AT') {
    return;
  }
  if (params.customer.type !== CustomerType.COMPANY) {
    return;
  }

  const grossTotal = toMoney(params.totalGross);
  if (!grossTotal.greaterThan(AT_HIGH_VALUE_INVOICE_GROSS_THRESHOLD_EUR)) {
    return;
  }

  if (params.customer.vat_id?.trim()) {
    return;
  }

  throw new UnprocessableEntityException({
    code: AT_RECIPIENT_UID_REQUIRED_CODE,
    message:
      'Customer UID is required for business recipients when an Austrian seller issues an invoice above EUR 10,000 gross.',
    missingFields: ['vat_id'],
  });
}

export async function loadAccountingProfile(
  tx: Prisma.TransactionClient,
  tenantId: string,
  legalEntityId: string,
): Promise<LegalEntityAccountingProfile> {
  const profile = await tx.legalEntityAccountingProfile.findFirst({
    where: {
      tenant_id: tenantId,
      legal_entity_id: legalEntityId,
    },
  });
  if (!profile) {
    throw new UnprocessableEntityException({
      code: 'ACCOUNTING_MAPPING_INCOMPLETE',
      message: 'Accounting profile is not configured for this legal entity.',
      missingFields: ['accounting_profile'],
    });
  }
  return profile;
}

type LineCategoryParams = {
  invoice: Pick<Invoice, 'tax_mode' | 'tax_case' | 'workshop_order_id'>;
  item: Pick<
    InvoiceItem,
    | 'tax_rate'
    | 'line_kind'
    | 'catalog_item_id'
    | 'revenue_group_id'
    | 'revenue_group_name'
  >;
  catalogItem: {
    revenue_group_id: number | null;
    revenue_group: { id: number; name: string } | null;
  } | null;
  /** Type of the workshop line this invoice line was built from (AUT-2595), if any. */
  workshopLineType?: string | null;
};

/** AUT-644: deposits and Altteil VAT have their own accounts, whatever revenue group the part has. */
const CORE_LINE_CATEGORIES: Partial<
  Record<
    InvoiceLineKind,
    { sourceCategoryKey: string; sourceCategoryLabel: string }
  >
> = {
  CORE_CHARGE: {
    sourceCategoryKey: FIXED_SOURCE_CATEGORY_KEYS.CORE_CHARGE,
    sourceCategoryLabel: 'Altteilpfand',
  },
  BATTERY_DEPOSIT: {
    sourceCategoryKey: FIXED_SOURCE_CATEGORY_KEYS.CORE_CHARGE,
    sourceCategoryLabel: 'Altteilpfand',
  },
  ALTTEIL_VAT: {
    sourceCategoryKey: FIXED_SOURCE_CATEGORY_KEYS.ALTTEIL_VAT,
    sourceCategoryLabel: 'Umsatzsteuer auf Altteile',
  },
};

function coreLineCategory(kind: InvoiceLineKind | null | undefined) {
  return kind ? CORE_LINE_CATEGORIES[kind] : undefined;
}

function taxFreeCaseOf({
  invoice,
}: {
  invoice: Pick<LineCategoryParams['invoice'], 'tax_case'>;
}) {
  return invoice.tax_case && invoice.tax_case !== InvoiceTaxCase.DOMESTIC
    ? invoice.tax_case
    : undefined;
}

/** The account a later refund of a deposit line is booked to, frozen with the invoice. */
export function resolveRefundAllocation(
  params: LineCategoryParams & {
    profile: LegalEntityAccountingProfile;
    seller: LegalEntity;
  },
): ResolvedAccountingAllocation | null | undefined {
  const { line_kind: kind } = params.item;
  if (!kind || !DEPOSIT_LINE_KINDS.has(kind)) return undefined;
  // A tax-free refund goes back to the account and tax code of the charge (AUT-3330).
  if (taxFreeCaseOf(params)) return undefined;
  return resolveAccountingAllocation(
    params.profile,
    params.seller.country_iso,
    {
      ...resolveLineCategory(params),
      sourceCategoryKey: FIXED_SOURCE_CATEGORY_KEYS.CORE_REFUND,
      sourceCategoryLabel: 'Altteilpfand Rückzahlung',
    },
  );
}

/** Source category, tax mode and rate of an invoice line: what a mapping rule is looked up by. */
export function resolveLineCategory(
  params: LineCategoryParams,
): AccountingLineResolutionInput {
  const taxMode: AccountingTaxMode =
    params.invoice.tax_mode === InvoiceTaxMode.MARGIN_SCHEME
      ? 'MARGIN_SCHEME'
      : 'STANDARD';
  const taxRate = params.item.tax_rate.toFixed(2);

  // AUT-3330: one revenue account per tax case, whatever the revenue group of the line.
  const taxFreeCase = taxFreeCaseOf(params);
  if (taxFreeCase) {
    return {
      sourceCategoryKey: taxCaseSourceCategoryKey(taxFreeCase),
      sourceCategoryLabel: TAX_CASE_CATEGORY_LABELS[taxFreeCase],
      taxMode,
      taxRate: '0.00',
    };
  }

  if (taxMode === 'MARGIN_SCHEME') {
    return {
      sourceCategoryKey: FIXED_SOURCE_CATEGORY_KEYS.VEHICLE_MARGIN,
      sourceCategoryLabel: 'Vehicle margin scheme',
      taxMode,
      taxRate: '0.00',
    };
  }

  const coreCategory = coreLineCategory(params.item.line_kind);
  if (coreCategory) {
    return { ...coreCategory, taxMode, taxRate };
  }

  if (params.catalogItem?.revenue_group) {
    return {
      sourceCategoryKey: `revenue_group:${params.catalogItem.revenue_group.id}`,
      sourceCategoryLabel: params.catalogItem.revenue_group.name,
      taxMode,
      taxRate,
      revenueGroupId: params.catalogItem.revenue_group.id,
    };
  }

  // AUT-2595: a line with a configured group (default group or named group) uses that group's mapping.
  if (typeof params.item.revenue_group_id === 'number') {
    return {
      sourceCategoryKey: `revenue_group:${params.item.revenue_group_id}`,
      sourceCategoryLabel:
        params.item.revenue_group_name ?? 'Manual invoice lines',
      taxMode,
      taxRate,
      revenueGroupId: params.item.revenue_group_id,
    };
  }

  // Labor is a workshop line without catalog item and group; ancillary-service (FEE) lines are manual lines.
  if (
    params.invoice.workshop_order_id &&
    !params.item.catalog_item_id &&
    params.workshopLineType !== 'FEE' &&
    (params.item.revenue_group_name === null ||
      params.item.revenue_group_name === 'Labor / workshop services')
  ) {
    return {
      sourceCategoryKey: FIXED_SOURCE_CATEGORY_KEYS.LABOR,
      sourceCategoryLabel: 'Labor / workshop services',
      taxMode,
      taxRate,
    };
  }

  return {
    sourceCategoryKey: FIXED_SOURCE_CATEGORY_KEYS.MANUAL_LINE,
    sourceCategoryLabel:
      params.item.revenue_group_name ?? 'Manual invoice lines',
    taxMode,
    taxRate,
  };
}

/** Names the tax case whose row lacks an account, and the legal entity whose profile holds the row (AUT-4866). */
function missingTaxCaseRow(
  invoice: Pick<Invoice, 'tax_case'>,
  seller: LegalEntity,
  profile: LegalEntityAccountingProfile,
) {
  const taxCase = taxFreeCaseOf({ invoice });
  // Without a debtor account no line resolves, so the row of the tax case is not the gap.
  if (!taxCase || !profile.default_debtor_account?.trim()) return {};
  return { taxCase, legalEntityId: seller.id };
}

/** `index` is the zero-based position of the first line without an account. */
export function accountingMappingIncomplete(
  index: number,
  taxRate: string,
  taxCaseRow: { taxCase?: InvoiceTaxCase; legalEntityId?: string } = {},
): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: 'ACCOUNTING_MAPPING_INCOMPLETE',
    message: 'Accounting mapping is incomplete for one or more invoice lines.',
    missingFields: ['mapping_rules'],
    // 1-based position (rows can be recreated on save); sent to clients via the detail-key allowlist.
    lineNumber: String(index + 1),
    taxRate,
    ...taxCaseRow,
  });
}

export function resolveLineAllocation(
  params: LineCategoryParams & {
    profile: LegalEntityAccountingProfile;
    seller: LegalEntity;
  },
): ResolvedAccountingAllocation | null {
  return resolveAccountingAllocation(
    params.profile,
    params.seller.country_iso,
    resolveLineCategory(params),
  );
}

/** Catalog items and workshop line types that decide the category of each line. */
export async function loadLineCategorySources(
  tx: Prisma.TransactionClient,
  tenantId: string,
  items: InvoiceItem[],
) {
  const catalogItemIds = items
    .map((item) => item.catalog_item_id)
    .filter((id): id is string => Boolean(id));
  const catalogItems =
    catalogItemIds.length > 0
      ? await tx.catalogItem.findMany({
          where: { tenant_id: tenantId, id: { in: catalogItemIds } },
          include: { revenue_group: true },
        })
      : [];
  const catalogItemMap = new Map(catalogItems.map((item) => [item.id, item]));
  const workshopLineIds = items
    .map((item) => item.workshop_task_line_item_id)
    .filter((id): id is string => Boolean(id));
  const workshopLines =
    workshopLineIds.length > 0
      ? await tx.workshopTaskLineItem.findMany({
          where: { tenant_id: tenantId, id: { in: workshopLineIds } },
          select: {
            id: true,
            type: true,
            item_no: true,
            description: true,
            quantity: true,
            cost_bearer: true,
            workshop_task: { select: { cost_bearer: true } },
          },
        })
      : [];
  const workshopLineById = new Map(
    workshopLines.map((line) => [line.id, line]),
  );

  return (item: InvoiceItem) => ({
    catalogItem: item.catalog_item_id
      ? (catalogItemMap.get(item.catalog_item_id) ?? null)
      : null,
    workshopLineType: item.workshop_task_line_item_id
      ? (workshopLineById.get(item.workshop_task_line_item_id)?.type ?? null)
      : null,
    workshopLine: item.workshop_task_line_item_id
      ? (workshopLineById.get(item.workshop_task_line_item_id) ?? null)
      : null,
  });
}

type LineSources = ReturnType<
  Awaited<ReturnType<typeof loadLineCategorySources>>
>;

/** AUT-4423: unit and part number of one invoice item. */
function itemReferences(
  item: InvoiceItem,
  sources: LineSources,
  saleLine: SaleLineReference | null,
): InvoiceLineReferences {
  const line = sources.workshopLine;
  return invoiceLineReferences({
    catalogItem: saleLine ? saleLine.catalogItem : sources.catalogItem,
    workshopLineType: sources.workshopLineType,
    workshopItemNo: line?.item_no ?? null,
    workshopDescription: line?.description ?? null,
    saleLineType: saleLine?.saleLineType ?? null,
    shopSupplies: item.is_shop_supplies,
    fixedPrice: item.is_fixed_price,
    quantityReplaced: line
      ? isQuantityReplacedByGoodwillSplit(item.quantity, line)
      : false,
  });
}

/**
 * AUT-4550/4555: money that is not revenue needs no mapping rule of its own (it must not be booked as 0 % revenue).
 * It takes the debtor of the invoice's first revenue line; the export books it to the profile's own account.
 */
function nonRevenueAllocation(
  marker: InvoiceItemNonRevenue,
  items: InvoiceItem[],
  allocationOf: (item: InvoiceItem) => ResolvedAccountingAllocation | null,
): ResolvedAccountingAllocation | null {
  const revenueItem = items.find((item) => !item.non_revenue);
  const base = revenueItem ? allocationOf(revenueItem) : null;
  const own =
    marker === InvoiceItemNonRevenue.NOVA
      ? novaAllocation
      : passThroughAllocation;
  return base && own(base);
}

export async function resolveInvoiceLineAllocations(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoice: Invoice & { items: InvoiceItem[] },
  seller: LegalEntity,
  profile: LegalEntityAccountingProfile,
): Promise<
  Array<{
    id: string;
    description: string;
    quantity: Prisma.Decimal;
    unitPrice: Prisma.Decimal;
    grossUnitPrice: Prisma.Decimal | null;
    taxRate: Prisma.Decimal;
    taxReason: string | null;
    isFixedPrice?: boolean;
    lineDiscountType: DiscountType | null;
    lineDiscountValue: Prisma.Decimal | null;
    lineDiscountGross: Prisma.Decimal | null;
    nonRevenue: InvoiceItemNonRevenue | null;
    novaDetails?: Prisma.JsonValue;
    revenueGroupName: string | null;
    accountingAllocation: ResolvedAccountingAllocation;
    lineKind?: InvoiceLineKind | null;
    linkedLineId?: string | null;
    coreValueNet?: Prisma.Decimal | null;
    refundAllocation?: ResolvedAccountingAllocation;
    references: InvoiceLineReferences;
  }>
> {
  const sourcesOf = await loadLineCategorySources(tx, tenantId, invoice.items);

  const saleLineAt = await loadSaleLineReferences(
    tx,
    tenantId,
    invoice.vehicle_sale_id,
  );
  const paramsOf = (item: InvoiceItem) => ({
    invoice,
    item,
    profile,
    seller,
    ...sourcesOf(item),
  });
  const allocationOf = (item: InvoiceItem) =>
    resolveLineAllocation(paramsOf(item));

  return invoice.items.map((item, index) => {
    const sources = sourcesOf(item);
    const categoryParams = paramsOf(item);
    const allocation = item.non_revenue
      ? nonRevenueAllocation(item.non_revenue, invoice.items, allocationOf)
      : resolveLineAllocation(categoryParams);
    const refundAllocation = resolveRefundAllocation(categoryParams);
    if (!allocation || refundAllocation === null) {
      throw accountingMappingIncomplete(
        index,
        item.tax_rate.toFixed(2),
        missingTaxCaseRow(invoice, seller, profile),
      );
    }
    return {
      id: item.id,
      description: item.description,
      quantity: item.quantity,
      unitPrice: item.unit_price,
      grossUnitPrice: item.gross_unit_price,
      taxRate: item.tax_rate,
      taxReason: item.tax_reason,
      ...(item.is_fixed_price ? { isFixedPrice: true } : {}),
      ...(item.is_free_of_charge ? { isFreeOfCharge: true } : {}),
      lineDiscountType: item.line_discount_type,
      lineDiscountValue: item.line_discount_value,
      lineDiscountGross: item.line_discount_gross,
      nonRevenue: item.non_revenue,
      ...(item.nova_details ? { novaDetails: item.nova_details } : {}),
      revenueGroupName: item.revenue_group_name,
      accountingAllocation: allocation,
      lineKind: item.line_kind,
      linkedLineId: item.linked_line_id,
      coreValueNet: item.core_value_net,
      ...(refundAllocation ? { refundAllocation } : {}),
      references: itemReferences(item, sources, saleLineAt(item.position)),
    };
  });
}

export function computeInvoiceDates(
  invoice: Pick<Invoice, 'date' | 'supply_date_from' | 'supply_date_to'> &
    Partial<Pick<Invoice, 'due_date' | 'due_date_manual'>>,
  paymentDays: number,
  timeZone = DEFAULT_INVOICE_TIME_ZONE,
): {
  supplyFrom: Date;
  supplyTo: Date;
  dueDate: Date;
} {
  if (
    paymentDays === null ||
    paymentDays === undefined ||
    !Number.isInteger(paymentDays) ||
    paymentDays < 0
  ) {
    throw new UnprocessableEntityException({
      code: INVOICE_PAYMENT_TERMS_MISSING_CODE,
      message:
        'Payment terms days must be configured on the customer or legal entity before issuing an invoice.',
    });
  }

  const invoiceDay = calendarDateInTimeZone(invoice.date, timeZone);
  // Noon UTC maps to the exact same calendar day in every timezone from UTC-11 to UTC+11.
  const defaultSupplyDate = new Date(`${invoiceDay}T12:00:00.000Z`);
  const supplyFrom = invoice.supply_date_from ?? defaultSupplyDate;
  const supplyTo = invoice.supply_date_to ?? supplyFrom;
  // A due date set by hand on the draft is kept; it still must not precede the invoice day.
  const manualDue = invoice.due_date_manual ? invoice.due_date : null;
  const dueDay = manualDue
    ? calendarDateInTimeZone(manualDue, 'UTC')
    : addCalendarDays(invoiceDay, paymentDays);
  assertDueNotBeforeInvoiceDate(dueDay, invoiceDay);
  const dueDate = new Date(`${dueDay}T12:00:00.000Z`);
  return { supplyFrom, supplyTo, dueDate };
}
