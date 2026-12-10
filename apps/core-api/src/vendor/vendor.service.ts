import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { Vendor, Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import {
  assertVendorTaxIdentity,
  assertVendorTaxIdentityAfterUpdate,
  normalizeVendorCountry,
  normalizeVendorText,
  normalizeVendorVatId,
} from './vendor-tax-identity.validation.js';

type VendorAddressInput = {
  addressStreet?: string | null;
  addressZip?: string | null;
  addressCity?: string | null;
  addressCountry?: string | null;
  vatId?: string | null;
};

/** Normalised address columns of the fields that were sent. Blank clears. */
function toAddressColumns(data: VendorAddressInput) {
  const pick = <T>(
    sent: string | null | undefined,
    normalize: (v: string | null | undefined) => T,
  ) => (sent === undefined ? undefined : normalize(sent));
  return {
    address_street: pick(data.addressStreet, normalizeVendorText),
    address_zip: pick(data.addressZip, normalizeVendorText),
    address_city: pick(data.addressCity, normalizeVendorText),
    address_country: pick(data.addressCountry, normalizeVendorCountry),
    vat_id: pick(data.vatId, normalizeVendorVatId),
  };
}
import {
  normalizeVendorBank,
  toVendorBankChanges,
  type VendorBankChange,
} from './vendor-bank.js';

/** Skonto needs days and percent together, and its window ends before the net due date. */
function assertValidPaymentTerms(terms: {
  paymentTermDays?: number | null;
  skontoDays?: number | null;
  skontoPercent?: number | null;
}) {
  const hasDays = terms.skontoDays != null;
  const hasPercent = terms.skontoPercent != null;
  if (hasDays !== hasPercent) {
    throw new BadRequestException(
      'Skonto days and Skonto percent must be set together',
    );
  }
  // No net days means the 30-day default.
  const netDays = terms.paymentTermDays ?? 30;
  if (hasDays && terms.skontoDays! >= netDays) {
    throw new BadRequestException(
      'Skonto days must be shorter than the payment term',
    );
  }
}

export type VendorContactInput = {
  name: string;
  role?: string | null;
  phone?: string | null;
  email?: string | null;
};

function normalizeText(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/** Stored as a JSON list; blank optional fields are dropped so the UI never renders empty links. */
function normalizeContacts(
  contacts: VendorContactInput[] | undefined,
): Prisma.InputJsonValue {
  return (contacts ?? []).map((contact) => ({
    name: contact.name.trim(),
    role: normalizeText(contact.role),
    phone: normalizeText(contact.phone),
    email: normalizeText(contact.email),
  }));
}

/** Phone and contacts of a create or update; fields that were not sent stay untouched. */
function contactPatch(data: {
  phone?: string | null;
  contacts?: VendorContactInput[];
}) {
  return {
    phone: data.phone === undefined ? undefined : normalizeText(data.phone),
    contacts:
      data.contacts === undefined
        ? undefined
        : normalizeContacts(data.contacts),
  };
}

@Injectable()
export class VendorService {
  constructor(
    private prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  async create(
    data: {
      name: string;
      email: string;
      accountNumber: string;
      phone?: string | null;
      contacts?: VendorContactInput[];
      iban?: string | null;
      bic?: string | null;
      brandIds?: number[];
      paymentTermDays?: number | null;
      skontoDays?: number | null;
      skontoPercent?: number | null;
    } & VendorAddressInput,
  ): Promise<Vendor> {
    const tenantId = await this.tenantContext.getTenantId();

    if (data.brandIds?.length) {
      const validBrandsCount = await this.prisma.brand.count({
        where: {
          id: { in: data.brandIds },
          tenant_id: tenantId,
        },
      });
      if (validBrandsCount !== data.brandIds.length) {
        throw new BadRequestException(
          'One or more brands are invalid or belong to another tenant',
        );
      }
    }

    assertValidPaymentTerms(data);
    const address = toAddressColumns(data);
    assertVendorTaxIdentity(
      address.address_country ?? null,
      address.vat_id ?? null,
    );
    const bank = normalizeVendorBank(data);

    const vendor = await this.prisma.vendor.create({
      data: {
        tenant_id: tenantId,
        name: data.name,
        email: data.email,
        account_number: data.accountNumber,
        ...contactPatch(data),
        ...bank,
        payment_term_days: data.paymentTermDays,
        skonto_days: data.skontoDays,
        skonto_percent: data.skontoPercent,
        ...address,
        supportedBrands: data.brandIds?.length
          ? {
              connect: data.brandIds.map((id) => ({ id })),
            }
          : undefined,
      },
      include: {
        supportedBrands: true,
      },
    });

    return vendor;
  }

  async findAll(params?: Prisma.VendorFindManyArgs): Promise<{
    data: Prisma.VendorGetPayload<{ include: { supportedBrands: true } }>[];
    total: number;
  }> {
    const tenantId = await this.tenantContext.getTenantId();
    // return type any to support paginated response
    if (
      params &&
      (params.where || params.orderBy || params.skip !== undefined)
    ) {
      const [data, total] = await Promise.all([
        this.prisma.vendor.findMany({
          ...params,
          where: { ...(params.where ?? {}), tenant_id: tenantId },
          include: {
            supportedBrands: true,
          },
        }),
        this.prisma.vendor.count({
          where: { ...(params.where ?? {}), tenant_id: tenantId },
        }),
      ]);
      return { data, total };
    }

    const result = await this.prisma.vendor.findMany({
      where: { tenant_id: tenantId },
      include: {
        supportedBrands: true,
      },
      orderBy: { name: 'asc' },
    });
    return { data: result, total: result.length };
  }

  async findOne(id: string): Promise<
    Prisma.VendorGetPayload<{
      include: {
        supportedBrands: true;
        purchase_orders: {
          include: { items: true };
        };
        purchase_invoices: true;
      };
    }>
  > {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const vendor = await this.prisma.vendor.findFirst({
      where: { id, tenant_id: tenantId },
      include: {
        supportedBrands: true,
        purchase_orders: {
          where: { site_id: siteId },
          orderBy: { createdAt: 'desc' },
          take: 20,
          include: {
            items: true,
          },
        },
        purchase_invoices: {
          orderBy: { createdAt: 'desc' },
          take: 20,
        },
      },
    });
    if (!vendor) {
      throw new NotFoundException(`Vendor ${id} not found`);
    }
    return vendor;
  }

  async update(
    id: string,
    data: {
      name?: string;
      email?: string;
      accountNumber?: string;
      phone?: string | null;
      contacts?: VendorContactInput[];
      iban?: string | null;
      bic?: string | null;
      brandIds?: number[];
      paymentTermDays?: number | null;
      skontoDays?: number | null;
      skontoPercent?: number | null;
    } & VendorAddressInput,
  ): Promise<Vendor> {
    const tenantId = await this.tenantContext.getTenantId();
    const existing = await this.prisma.vendor.findFirst({
      where: { id, tenant_id: tenantId },
    });
    if (!existing) {
      throw new NotFoundException(`Vendor ${id} not found`);
    }

    const bank = normalizeVendorBank(data);

    assertValidPaymentTerms({
      paymentTermDays:
        data.paymentTermDays === undefined
          ? existing.payment_term_days
          : data.paymentTermDays,
      skontoDays:
        data.skontoDays === undefined ? existing.skonto_days : data.skontoDays,
      skontoPercent:
        data.skontoPercent === undefined
          ? existing.skonto_percent === null
            ? null
            : Number(existing.skonto_percent)
          : data.skontoPercent,
    });

    const address = toAddressColumns(data);
    assertVendorTaxIdentityAfterUpdate(existing, address);

    if (data.brandIds?.length) {
      const validBrandsCount = await this.prisma.brand.count({
        where: {
          id: { in: data.brandIds },
          tenant_id: tenantId,
        },
      });
      if (validBrandsCount !== data.brandIds.length) {
        throw new BadRequestException(
          'One or more brands are invalid or belong to another tenant',
        );
      }
    }

    const vendor = await this.prisma.vendor.update({
      where: { id },
      data: {
        name: data.name,
        email: data.email,
        account_number: data.accountNumber,
        ...contactPatch(data),
        ...bank,
        payment_term_days: data.paymentTermDays,
        skonto_days: data.skontoDays,
        skonto_percent: data.skontoPercent,
        ...address,
        supportedBrands: data.brandIds
          ? {
              set: data.brandIds.map((id) => ({ id })),
            }
          : undefined,
      },
      include: {
        supportedBrands: true,
      },
    });

    return vendor;
  }

  /** Who changed the IBAN or BIC and when, newest first. Values are masked. */
  async getBankHistory(vendorId: string): Promise<VendorBankChange[]> {
    const tenantId = await this.tenantContext.getTenantId();
    const vendor = await this.prisma.vendor.findFirst({
      where: { id: vendorId, tenant_id: tenantId },
      select: { id: true },
    });
    if (!vendor) {
      throw new NotFoundException(`Vendor ${vendorId} not found`);
    }
    const rows = await this.prisma.auditLog.findMany({
      where: {
        tenant_id: tenantId,
        entity_type: 'Vendor',
        entity_id: vendorId,
        OR: [
          { action: 'CREATE' },
          {
            action: 'UPDATE',
            OR: [
              { changed_fields: { array_contains: 'iban' } },
              { changed_fields: { array_contains: 'bic' } },
            ],
          },
        ],
      },
      orderBy: { occurred_at: 'desc' },
      take: 50,
      select: {
        before: true,
        after: true,
        actor_email: true,
        occurred_at: true,
      },
    });
    return toVendorBankChanges(rows);
  }

  async remove(id: string): Promise<Vendor> {
    const tenantId = await this.tenantContext.getTenantId();
    const vendor = await this.prisma.vendor.findFirst({
      where: { id, tenant_id: tenantId },
    });
    if (!vendor) {
      throw new NotFoundException(`Vendor ${id} not found`);
    }

    // Vendors are tenant-wide: links are counted across all sites.
    const [
      purchaseOrdersCount,
      purchaseInvoicesCount,
      vehiclePurchasesCount,
      vendorArticlesCount,
    ] = await Promise.all([
      // site-scope-exempt: vendors are tenant-wide, so delete checks span all sites
      this.prisma.purchaseOrder.count({
        where: { tenant_id: tenantId, vendor_id: id },
      }),
      this.prisma.purchaseInvoice.count({
        where: { tenant_id: tenantId, vendor_id: id },
      }),
      // site-scope-exempt: vendors are tenant-wide, so delete checks span all sites
      this.prisma.vehiclePurchase.count({
        where: { tenant_id: tenantId, vendor_id: id },
      }),
      this.prisma.vendorArticle.count({
        where: { tenant_id: tenantId, vendor_id: id },
      }),
    ]);

    if (
      purchaseOrdersCount > 0 ||
      purchaseInvoicesCount > 0 ||
      vehiclePurchasesCount > 0 ||
      vendorArticlesCount > 0
    ) {
      throw new BadRequestException({
        code: 'VENDOR_HAS_LINKED_RECORDS',
        message: 'Vendor cannot be deleted because linked records exist.',
        purchaseOrders: String(purchaseOrdersCount),
        purchaseInvoices: String(purchaseInvoicesCount),
        vehiclePurchases: String(vehiclePurchasesCount),
        vendorArticles: String(vendorArticlesCount),
      });
    }

    const deleteResult = await this.prisma.vendor.deleteMany({
      where: { id, tenant_id: tenantId },
    });

    if (deleteResult.count === 0) {
      throw new NotFoundException(`Vendor ${id} not found`);
    }

    return vendor;
  }

  async getArticles(vendorId: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const vendor = await this.prisma.vendor.findFirst({
      where: { id: vendorId, tenant_id: tenantId },
    });
    if (!vendor) {
      throw new NotFoundException(`Vendor ${vendorId} not found`);
    }

    return this.prisma.vendorArticle.findMany({
      where: { tenant_id: tenantId, vendor_id: vendorId },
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
  }
}
