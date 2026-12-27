import {
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  Prisma,
  type Customer,
  type CustomerConsent,
  type CustomerConsentChannel,
  type CustomerConsentPurpose,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { readMarketingContactFlags } from '../customer/customer-marketing-flags.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  contactKey,
  eventsForPresentContact,
  hasUnreadableContactPoint,
  isForPresentContact,
} from './consent-contact.js';
import { auditConsentCreated } from './customer-consent-audit.js';
import { marketingGrantProofComplete } from './customer-consent-event-validation.js';
import {
  assertCustomerInTenant,
  resolveConsentActorMemberId,
} from './customer-consent.controller-context.js';
import {
  pickLatestLedgerEvent,
  type LedgerEventSlice,
} from './customer-consent.permissions.js';
import { MARKETING_CONSENT_PURPOSES } from './customer-consent.purposes.js';
import { CustomerConsentService } from './customer-consent.service.js';
import type {
  ConfirmNewAddressConsentDto,
  ConfirmNewAddressConsentResponseDto,
  NewAddressConsentResponseDto,
  NewAddressField,
} from './dto/customer-consent-new-address.dto.js';

const FIELD_CHANNELS: Record<NewAddressField, CustomerConsentChannel[]> = {
  email: ['EMAIL'],
  phone: ['SMS', 'PHONE'],
};

type Company = { id: string; name: string; actorMemberId: string | null };

type LedgerRow = CustomerConsent & {
  contact_point: { encrypted_address: string } | null;
};

/**
 * The grants of an earlier address: the newest entry of a purpose is a proven grant for another contact point and
 * no grant counts for the present one. A withdrawal is never carried over.
 */
export function grantsOfEarlierAddress(
  rows: LedgerRow[],
  customer: { email: string | null; phone: string | null },
): LedgerRow[] {
  const counting = eventsForPresentContact(rows, customer);
  return MARKETING_CONSENT_PURPOSES.flatMap((purpose: CustomerConsentPurpose) =>
    (['EMAIL', 'SMS', 'PHONE'] as const).flatMap((channel) => {
      const newest = latest(rows, purpose, channel);
      const valid = latest(counting, purpose, channel);
      const hasCounting =
        valid?.status === 'GRANTED' && marketingGrantProofComplete(valid);
      const carriable =
        newest?.status === 'GRANTED' &&
        marketingGrantProofComplete(newest) &&
        !isForPresentContact(newest, customer) &&
        !hasUnreadableContactPoint(newest);
      return carriable && !hasCounting ? [newest] : [];
    }),
  );
}

function latest(
  rows: LedgerRow[],
  purpose: CustomerConsentPurpose,
  channel: CustomerConsentChannel,
): LedgerRow | null {
  return pickLatestLedgerEvent(
    rows as unknown as LedgerEventSlice[],
    purpose,
    channel,
  ) as LedgerRow | null;
}

/** Asked once after a changed e-mail address or number: does the customer agree for the new one too (AUT-4700). */
@Injectable()
export class CustomerConsentNewAddressService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly consent: CustomerConsentService,
    private readonly audit: AuditService,
  ) {}

  async getPending(
    customerId: string,
    field: NewAddressField,
  ): Promise<NewAddressConsentResponseDto> {
    const { tenantId, customer, companies } = await this.load(customerId);
    const pending = await Promise.all(
      companies.map(async (company) => {
        const rows = await this.pendingRows(
          this.prisma,
          tenantId,
          company.id,
          customer,
          field,
        );
        return rows.map((row) => ({
          purpose: row.purpose,
          channel: row.channel,
          company_name: company.name,
        }));
      }),
    );
    return { pending: pending.flat() };
  }

  async confirm(
    customerId: string,
    dto: ConfirmNewAddressConsentDto,
  ): Promise<ConfirmNewAddressConsentResponseDto> {
    const { tenantId, customer, companies } = await this.load(customerId);
    const channel = FIELD_CHANNELS[dto.field][0];
    if (
      contactKey(channel, dto.address) !==
      contactKey(channel, customer[dto.field])
    ) {
      throw new ConflictException(
        'The address changed. Reload and ask the customer again.',
      );
    }
    const recorded = await this.prisma.$transaction(async (tx) => {
      let total = 0;
      for (const company of companies) {
        total += await this.carryOver(tx, {
          tenantId,
          company,
          customer,
          field: dto.field,
        });
      }
      return total;
    });
    return { recorded };
  }

  /** The customer and the companies the acting member has a site in. */
  private async load(customerId: string) {
    const tenantId = await this.tenantContext.getTenantId();
    await assertCustomerInTenant(this.prisma, tenantId, customerId);
    const customer = await this.prisma.customer.findFirstOrThrow({
      where: { tenant_id: tenantId, id: customerId },
    });
    if (isContactBlocked(customer)) {
      return { tenantId, customer, companies: [] };
    }
    const entities = await this.prisma.legalEntity.findMany({
      where: { tenant_id: tenantId, is_active: true },
      select: { id: true, name: true },
      orderBy: { createdAt: 'asc' },
    });
    const restricted = await this.prisma.customerCommunicationState.findMany({
      where: {
        tenant_id: tenantId,
        customer_id: customerId,
        processing_status: { not: 'ACTIVE' },
      },
      select: { controller_legal_entity_id: true },
    });
    const closed = new Set(
      restricted.map((state) => state.controller_legal_entity_id),
    );
    const companies: Company[] = [];
    for (const entity of entities.filter(({ id }) => !closed.has(id))) {
      try {
        const actorMemberId = await resolveConsentActorMemberId(
          this.prisma,
          this.tenantContext,
          tenantId,
          entity.id,
        );
        companies.push({ ...entity, actorMemberId });
      } catch (error) {
        if (!(error instanceof ForbiddenException)) throw error;
        // No site in this company: its consents are neither shown nor written.
      }
    }
    return { tenantId, customer, companies };
  }

  private async pendingRows(
    db: Pick<Prisma.TransactionClient, 'customerConsent'>,
    tenantId: string,
    controllerId: string,
    customer: Customer,
    field: NewAddressField,
  ): Promise<LedgerRow[]> {
    if (!customer[field]?.trim()) return [];
    const rows = await db.customerConsent.findMany({
      where: {
        tenant_id: tenantId,
        controller_legal_entity_id: controllerId,
        customer_id: customer.id,
        channel: { in: FIELD_CHANNELS[field] },
      },
      include: { contact_point: { select: { encrypted_address: true } } },
    });
    return grantsOfEarlierAddress(rows, customer);
  }

  private async carryOver(
    tx: Prisma.TransactionClient,
    p: {
      tenantId: string;
      company: Company;
      customer: Customer;
      field: NewAddressField;
    },
  ): Promise<number> {
    const { tenantId, company, customer, field } = p;
    await this.consent.ensureCommunicationStateRowInTx(
      tx,
      tenantId,
      company.id,
      customer.id,
    );
    const state = await this.consent.lockCommunicationState(
      tx,
      tenantId,
      company.id,
      customer.id,
    );
    // Read under the lock: a repeated answer finds its own grants and writes nothing.
    const rows = await this.pendingRows(
      tx,
      tenantId,
      company.id,
      customer,
      field,
    );
    for (const row of rows) {
      await this.writeGrant(tx, company, customer, row);
    }
    if (rows.length > 0) {
      await tx.customerCommunicationState.update({
        where: { id: state.id },
        data: { revision: state.revision + rows.length },
      });
    }
    return rows.length;
  }

  private async writeGrant(
    tx: Prisma.TransactionClient,
    company: Company,
    customer: Customer,
    earlier: LedgerRow,
  ): Promise<void> {
    const contactPoint = await this.consent.resolveContactPoint(
      tx,
      earlier.tenant_id,
      customer,
      earlier.channel,
    );
    const created = await tx.customerConsent.create({
      data: {
        id: randomUUID(),
        tenant_id: earlier.tenant_id,
        controller_legal_entity_id: company.id,
        customer_id: customer.id,
        contact_point_id: contactPoint?.id ?? null,
        channel: earlier.channel,
        purpose: earlier.purpose,
        status: 'GRANTED',
        basis: earlier.basis,
        sequence: earlier.sequence + 1,
        occurred_at: new Date(),
        source: 'PROFILE',
        actor_member_id: company.actorMemberId,
        text_version: earlier.text_version,
        text_language: earlier.text_language,
        text_snapshot: earlier.text_snapshot,
        evidence: { confirmed_for_new_address_of: earlier.id },
        retain_until: null,
      },
    });
    await auditConsentCreated(
      this.audit,
      tx,
      created,
      'customer-consent.confirmNewAddress',
      { confirmed_for_new_address_of: earlier.id },
    );
  }
}

function isContactBlocked(customer: Customer): boolean {
  const { privacyObjection, mailStop } = readMarketingContactFlags(
    customer.custom_fields,
  );
  return customer.legacy_restricted_at != null || privacyObjection || mailStop;
}
