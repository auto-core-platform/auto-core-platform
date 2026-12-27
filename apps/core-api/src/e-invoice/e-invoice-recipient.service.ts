import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { EInvoiceRecipientRequirement } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import type {
  EInvoiceRecipientDto,
  EInvoiceRecipientsResponseDto,
  InvoiceEInvoiceResponseDto,
  InvoiceEInvoiceValuesDto,
  UpdateInvoiceEInvoiceDto,
  UpsertEInvoiceRecipientDto,
} from './dto/e-invoice.dto.js';
import { assertAddressPair } from './e-invoice-seller.service.js';
import { lockSingleTenantTableRow } from '../purchase/purchase-lock.helpers.js';
import { assertCustomerNotErased } from '../customer/customer-erased.js';

const toRecipientDto = (
  row: EInvoiceRecipientRequirement,
): EInvoiceRecipientDto => ({
  legal_entity_id: row.legal_entity_id,
  customer_type: row.customer_type,
  required_profile: row.required_profile,
  preferred_profile: row.preferred_profile,
  electronic_address: row.electronic_address,
  electronic_address_scheme: row.electronic_address_scheme,
  buyer_reference: row.buyer_reference,
});

const values = (
  source: Partial<InvoiceEInvoiceValuesDto> | null | undefined,
): InvoiceEInvoiceValuesDto => ({
  e_invoice_profile: source?.e_invoice_profile ?? null,
  electronic_address: source?.electronic_address ?? null,
  electronic_address_scheme: source?.electronic_address_scheme ?? null,
  buyer_reference: source?.buyer_reference ?? null,
  purchase_order_reference: source?.purchase_order_reference ?? null,
});

/** What the billed party contributes to a draft of this seller. */
const defaultsOf = (
  recipient: EInvoiceRecipientRequirement | null,
): InvoiceEInvoiceValuesDto =>
  values(
    recipient && {
      ...recipient,
      e_invoice_profile:
        recipient.required_profile ?? recipient.preferred_profile,
    },
  );

/** Buyer facts of a recipient, and what a draft overrides of them. Never derived from CRM data. */
@Injectable()
export class EInvoiceRecipientService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  async list(customerId: string): Promise<EInvoiceRecipientsResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    await this.requireCustomer(tenantId, customerId);
    const [sellers, recipients] = await Promise.all([
      this.prisma.legalEntity.findMany({
        where: { tenant_id: tenantId, is_active: true },
        select: {
          id: true,
          name: true,
          eInvoiceSetting: { select: { entitled: true } },
        },
        orderBy: { name: 'asc' },
      }),
      this.prisma.eInvoiceRecipientRequirement.findMany({
        where: { tenant_id: tenantId, customer_id: customerId },
      }),
    ]);
    return {
      available:
        recipients.length > 0 ||
        sellers.some((seller) => seller.eInvoiceSetting?.entitled),
      sellers: sellers.map(({ id, name }) => ({ id, name })),
      recipients: recipients.map(toRecipientDto),
    };
  }

  async upsert(
    customerId: string,
    dto: UpsertEInvoiceRecipientDto,
  ): Promise<EInvoiceRecipientDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const customer = await this.requireCustomer(tenantId, customerId);
    if (customer.legacy_restricted_at) {
      throw new ConflictException('The customer is restricted');
    }
    const seller = await this.prisma.legalEntity.findFirst({
      where: { id: dto.legal_entity_id, tenant_id: tenantId },
      select: { id: true },
    });
    if (!seller) throw new NotFoundException('Legal entity not found');
    assertAddressPair(dto);

    const { legal_entity_id, ...facts } = dto;
    const row = await this.prisma.$transaction(async (tx) => {
      // AUT-4698: the row lock makes a running erasure finish first.
      await lockSingleTenantTableRow(tx, 'customers', tenantId, customerId);
      await assertCustomerNotErased(tx, tenantId, customerId);
      return tx.eInvoiceRecipientRequirement.upsert({
        where: {
          tenant_id_legal_entity_id_customer_id: {
            tenant_id: tenantId,
            legal_entity_id,
            customer_id: customerId,
          },
        },
        create: {
          tenant_id: tenantId,
          legal_entity_id,
          customer_id: customerId,
          ...facts,
        },
        update: facts,
      });
    });
    return toRecipientDto(row);
  }

  /** `customerId` previews a bill-to party the draft has not saved yet. */
  async getForInvoice(
    invoiceId: string,
    customerId?: string,
  ): Promise<InvoiceEInvoiceResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const invoice = await this.requireInvoice(tenantId, invoiceId);
    const billTo = customerId ?? invoice.customer_id;
    if (customerId) await this.requireCustomer(tenantId, customerId);
    const sellerId =
      invoice.site?.legal_entity_id ?? invoice.legal_entity_id ?? '';

    const [recipient, override, setting] = await Promise.all([
      this.prisma.eInvoiceRecipientRequirement.findFirst({
        where: {
          tenant_id: tenantId,
          legal_entity_id: sellerId,
          customer_id: billTo,
        },
      }),
      this.prisma.invoiceEInvoiceOverride.findFirst({
        where: { tenant_id: tenantId, invoice_id: invoiceId },
      }),
      this.prisma.legalEntityEInvoiceSetting.findFirst({
        where: { tenant_id: tenantId, legal_entity_id: sellerId },
      }),
    ]);
    return {
      relevant: Boolean(recipient || override || setting?.entitled),
      customer_type: recipient?.customer_type ?? null,
      overrides: values(override),
      defaults: defaultsOf(recipient),
    };
  }

  /** Replaces the overrides of a draft; a missing value falls back to the recipient. */
  async updateForInvoice(
    invoiceId: string,
    dto: UpdateInvoiceEInvoiceDto,
  ): Promise<InvoiceEInvoiceResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const invoice = await this.requireInvoice(tenantId, invoiceId);
    if (invoice.status !== 'DRAFT') {
      throw new ConflictException('Only a draft can be changed');
    }
    assertAddressPair(dto);
    const data = values(dto);
    await this.prisma.invoiceEInvoiceOverride.upsert({
      where: {
        tenant_id_invoice_id: { tenant_id: tenantId, invoice_id: invoiceId },
      },
      create: { tenant_id: tenantId, invoice_id: invoiceId, ...data },
      update: data,
    });
    return this.getForInvoice(invoiceId);
  }

  private async requireCustomer(tenantId: string, customerId: string) {
    const customer = await this.prisma.customer.findFirst({
      where: { id: customerId, tenant_id: tenantId },
      select: { id: true, legacy_restricted_at: true },
    });
    if (!customer) throw new NotFoundException('Customer not found');
    return customer;
  }

  private async requireInvoice(tenantId: string, invoiceId: string) {
    const sites = await this.siteContext.listAuthorizedSiteIds();
    const invoice = await this.prisma.invoice.findFirst({
      where: {
        id: invoiceId,
        tenant_id: tenantId,
        site_id: { in: sites },
      },
      select: {
        status: true,
        customer_id: true,
        legal_entity_id: true,
        site: { select: { legal_entity_id: true } },
      },
    });
    if (!invoice) throw new NotFoundException('Invoice not found');
    return invoice;
  }
}
