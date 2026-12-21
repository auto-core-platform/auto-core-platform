import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditLogAction,
  CustomFieldEntity,
  CustomerCommunicationProcessingStatus,
  CustomerNoteRetentionClass,
  Prisma,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { GDPR_ERASURE_AUDIT_SOURCE } from '../audit/audit-erased-customers.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { auditEntityTypeSpellings } from '../audit/audit-entity-type.util.js';
import { assertTenantAdmin } from '../site/site.authorization.js';
import { withPhoneDigits } from '../customer/customer-phone.util.js';
import { withMarketingContactFlags } from '../customer/customer-marketing-flags.js';
import { SignatureRequestService } from '../signature/signature-request.service.js';
import {
  anonymizeBookingRequests,
  anonymizeImportRows,
} from './customer-erasure-residue.js';
import {
  CUSTOMER_ERASURE_BLOCKED_CODE,
  collectCustomerErasureBlockers,
  type ErasureBlockerSummary,
} from './customer-erasure-blockers.js';
import { asPlainRecord } from './custom-fields.validation.js';

export interface Art15CustomFieldEntry {
  key: string;
  label: string;
  type: string;
  purpose: string;
  personal_data: boolean;
  retention_class: string;
  archived: boolean;
  value: unknown;
}

/** Customer columns the erasure clears; the audit row names them and never holds their values. */
const ERASED_CUSTOMER_FIELDS = [
  'company_name',
  'first_name',
  'last_name',
  'email',
  'phone',
  'vat_id',
  'address_street',
  'address_zip',
  'address_city',
  'salutation',
  'title',
  'title_suffix',
  'letter_salutation',
  'block_reason',
  'legacy_restricted_reason',
  'payment_terms_text',
  'custom_fields',
] as const;

/** Thrown inside the erase transaction to roll it back when another erase already finished. */
class CustomerAlreadyErasedError extends Error {}

@Injectable()
export class CustomFieldsGdprService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly auditService: AuditService,
    private readonly signatureRequests: SignatureRequestService,
  ) {}

  private mapCustomFieldEntries(
    rawValues: unknown,
    defsByKey: Map<
      string,
      {
        key: string;
        label: string;
        type: string;
        purpose: string;
        personal_data: boolean;
        retention_class: string;
        archived: boolean;
      }
    >,
  ): Art15CustomFieldEntry[] {
    const record = asPlainRecord(rawValues);
    const entries: Art15CustomFieldEntry[] = [];
    for (const [key, value] of Object.entries(record)) {
      if (value === undefined || value === null) continue;
      const def = defsByKey.get(key);
      entries.push({
        key,
        label: def?.label ?? key,
        type: def?.type ?? 'TEXT',
        purpose: def?.purpose ?? '',
        personal_data: def?.personal_data ?? true,
        retention_class: def?.retention_class ?? 'PARENT_OBJECT',
        archived: def?.archived ?? false,
        value,
      });
    }
    return entries;
  }

  /**
   * Change history of the customer record: date, action and field names only.
   * Never before/after/diff values, so erased personal data cannot resurface.
   */
  private async fetchChangeHistory(tenantId: string, customerId: string) {
    const rows = await this.prisma.auditLog.findMany({
      where: {
        tenant_id: tenantId,
        entity_type: { in: auditEntityTypeSpellings('Customer') },
        entity_id: customerId,
      },
      select: { occurred_at: true, action: true, changed_fields: true },
      orderBy: { occurred_at: 'asc' },
    });
    return rows.map((row) => ({
      occurred_at: row.occurred_at,
      action: row.action,
      changed_fields: Array.isArray(row.changed_fields)
        ? row.changed_fields.filter((f): f is string => typeof f === 'string')
        : [],
    }));
  }

  private async fetchPortableCustomerData(
    tenantId: string,
    customerId: string,
  ) {
    const [customer, vehicles, definitions, contactPoints, consentEvents] =
      await Promise.all([
        this.prisma.customer.findFirst({
          where: { id: customerId, tenant_id: tenantId },
        }),
        this.prisma.vehicle.findMany({
          where: { tenant_id: tenantId, customer_id: customerId },
        }),
        this.prisma.customFieldDefinition.findMany({
          where: { tenant_id: tenantId },
          orderBy: [{ sort_order: 'asc' }, { createdAt: 'asc' }],
        }),
        this.prisma.customerContactPoint.findMany({
          where: { tenant_id: tenantId, customer_id: customerId },
          select: {
            id: true,
            channel: true,
            is_current: true,
            transport_validity: true,
            created_at: true,
            updated_at: true,
          },
          orderBy: { created_at: 'asc' },
        }),
        this.prisma.customerConsent.findMany({
          where: { tenant_id: tenantId, customer_id: customerId },
          select: {
            id: true,
            channel: true,
            purpose: true,
            status: true,
            basis: true,
            sequence: true,
            occurred_at: true,
            recorded_at: true,
            source: true,
            text_version: true,
            text_language: true,
            revoked_at: true,
          },
          orderBy: [{ occurred_at: 'asc' }, { sequence: 'asc' }],
        }),
      ]);

    if (!customer) {
      throw new NotFoundException(`Customer with ID ${customerId} not found`);
    }

    const customerDefs = new Map(
      definitions
        .filter((d) => d.entity === CustomFieldEntity.CUSTOMER)
        .map((d) => [d.key, d]),
    );
    const vehicleDefs = new Map(
      definitions
        .filter((d) => d.entity === CustomFieldEntity.VEHICLE)
        .map((d) => [d.key, d]),
    );

    return {
      customer,
      customerDefs,
      vehicles: vehicles.map((v) => ({
        id: v.id,
        make: v.make,
        model: v.model,
        year: v.year,
        vin: v.vin,
        plate: v.plate,
        custom_fields: this.mapCustomFieldEntries(v.custom_fields, vehicleDefs),
      })),
      contactPoints,
      consentEvents,
    };
  }

  /**
   * Generates a GDPR Art. 15 access / export package for a customer, including all
   * stored custom field values (with labels) for the customer and their vehicles,
   * regardless of whether the custom_fields feature flag is currently ON or OFF
   * and regardless of whether definitions have been archived.
   */
  async exportCustomerArt15Package(customerId: string) {
    assertTenantAdmin(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();

    const tenantSites = await this.prisma.site.findMany({
      where: { tenant_id: tenantId },
      select: { id: true },
    });
    const tenantSiteIds = tenantSites.map((s) => s.id);

    const [
      portable,
      salesOrders,
      workshopOrders,
      invoices,
      customerNotes,
      vehicleRoles,
      changeHistory,
    ] = await Promise.all([
      this.fetchPortableCustomerData(tenantId, customerId),
      this.prisma.salesOrder.findMany({
        where: {
          tenant_id: tenantId,
          customer_id: customerId,
          OR: [{ site_id: { in: tenantSiteIds } }, { site_id: null }],
        },
        select: {
          id: true,
          order_number: true,
          status: true,
          total_amount: true,
          notes: true,
          vehicle_id: true,
          createdAt: true,
          updatedAt: true,
        },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.workshopOrder.findMany({
        where: {
          tenant_id: tenantId,
          customer_id: customerId,
          OR: [{ site_id: { in: tenantSiteIds } }, { site_id: null }],
        },
        select: {
          id: true,
          order_number: true,
          status: true,
          purpose: true,
          vehicle_id: true,
          odometer: true,
          reported_issue: true,
          notes: true,
          createdAt: true,
          updatedAt: true,
        },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.invoice.findMany({
        where: { tenant_id: tenantId, customer_id: customerId },
        select: {
          id: true,
          invoice_number: true,
          draft_number: true,
          status: true,
          date: true,
          due_date: true,
          currency: true,
          total_net: true,
          total_tax: true,
          total_gross: true,
          notes: true,
          vehicle_id: true,
          sales_order_id: true,
          workshop_order_id: true,
        },
        orderBy: { date: 'asc' },
      }),
      this.prisma.customerNote.findMany({
        where: { tenant_id: tenantId, customer_id: customerId },
        select: {
          id: true,
          body: true,
          pinned: true,
          author_role: true,
          retention_class: true,
          retain_until: true,
          legal_hold: true,
          erasure_restricted: true,
          created_at: true,
          updated_at: true,
          deleted_at: true,
        },
        orderBy: { created_at: 'asc' },
      }),
      this.prisma.vehicleParty.findMany({
        where: { tenant_id: tenantId, customer_id: customerId },
        select: {
          id: true,
          vehicle_id: true,
          role: true,
          valid_from: true,
          valid_to: true,
          source: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'asc' },
      }),
      this.fetchChangeHistory(tenantId, customerId),
    ]);

    const { customer, customerDefs } = portable;

    return {
      generatedAt: new Date().toISOString(),
      customer: {
        id: customer.id,
        type: customer.type,
        company_name: customer.company_name,
        salutation: customer.salutation,
        title: customer.title,
        title_suffix: customer.title_suffix,
        letter_salutation: customer.letter_salutation,
        first_name: customer.first_name,
        last_name: customer.last_name,
        email: customer.email,
        phone: customer.phone,
        vat_id: customer.vat_id,
        address_street: customer.address_street,
        address_zip: customer.address_zip,
        address_city: customer.address_city,
        address_country: customer.address_country,
        preferred_language: customer.preferred_language,
        contact_email_ok: customer.contact_email_ok,
        block_level: customer.block_level,
        block_reason: customer.block_reason,
        legacy_restricted_at: customer.legacy_restricted_at,
        legacy_restricted_reason: customer.legacy_restricted_reason,
        payment_terms_days: customer.payment_terms_days,
        payment_terms_text: customer.payment_terms_text,
        createdAt: customer.createdAt,
        updatedAt: customer.updatedAt,
        custom_fields: this.mapCustomFieldEntries(
          customer.custom_fields,
          customerDefs,
        ),
      },
      vehicles: portable.vehicles,
      contact_points: portable.contactPoints,
      consent_events: portable.consentEvents,
      sales_orders: salesOrders,
      workshop_orders: workshopOrders,
      invoices,
      customer_notes: customerNotes,
      vehicle_roles: vehicleRoles,
      change_history: changeHistory,
    };
  }

  /**
   * Generates a GDPR Art. 20 data portability export for a customer.
   * Staff-authored internal notes (CustomerNote) are strictly excluded.
   */
  async exportCustomerArt20Package(customerId: string) {
    assertTenantAdmin(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const portable = await this.fetchPortableCustomerData(tenantId, customerId);
    const { customer, customerDefs } = portable;

    return {
      generatedAt: new Date().toISOString(),
      art20_subset: true,
      customer: {
        id: customer.id,
        type: customer.type,
        company_name: customer.company_name,
        salutation: customer.salutation,
        title: customer.title,
        title_suffix: customer.title_suffix,
        letter_salutation: customer.letter_salutation,
        first_name: customer.first_name,
        last_name: customer.last_name,
        email: customer.email,
        phone: customer.phone,
        vat_id: customer.vat_id,
        address_street: customer.address_street,
        address_zip: customer.address_zip,
        address_city: customer.address_city,
        address_country: customer.address_country,
        preferred_language: customer.preferred_language,
        contact_email_ok: customer.contact_email_ok,
        createdAt: customer.createdAt,
        updatedAt: customer.updatedAt,
        custom_fields: this.mapCustomFieldEntries(
          customer.custom_fields,
          customerDefs,
        ),
      },
      vehicles: portable.vehicles,
      contact_points: portable.contactPoints,
      consent_events: portable.consentEvents,
    };
  }

  /**
   * Executes GDPR Art. 17 erasure/anonymisation for a customer and their owned
   * vehicles, clearing all custom_fields values so no shadow data survives deletion.
   * Works even when the custom_fields feature flag is OFF.
   * Refuses erasure when open receivables, credits/deposits, orders, or warranty claims exist (AUT-2819).
   */
  async eraseCustomerPersonalData(customerId: string) {
    assertTenantAdmin(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const actorUserId =
      this.tenantContext.getAuthenticatedUser()?.userId ?? null;

    const existing = await this.prisma.customer.findFirst({
      where: { id: customerId, tenant_id: tenantId },
      select: { id: true, email: true },
    });
    if (!existing) {
      throw new NotFoundException(`Customer with ID ${customerId} not found`);
    }

    // A second erase is a no-op: no write and no audit row (AUT-2665).
    if (await this.isCustomerErased(tenantId, customerId)) {
      return { id: customerId, erased: true, already_erased: true };
    }

    const preCheck = await collectCustomerErasureBlockers(
      this.prisma,
      tenantId,
      customerId,
    );
    if (preCheck.blocked) {
      throw buildErasureBlockedException(preCheck);
    }

    // The signature event references users.id; the token carries the Firebase uid.
    const signatureActor = actorUserId
      ? await this.prisma.user.findFirst({
          where: { firebaseUid: actorUserId, active_tenant_id: tenantId },
          select: { id: true },
        })
      : null;
    const signatureActorId = signatureActor?.id ?? null;

    const alreadyErased = await this.prisma
      .$transaction(async (tx) => {
        // Vehicle rows first: a vehicle PATCH locks its row and then the customer row (FK check), so erasing the
        // customer row before the vehicles lets both transactions wait on each other (deadlock).
        await tx.vehicle.updateMany({
          where: { tenant_id: tenantId, customer_id: customerId },
          data: { custom_fields: {} },
        });

        // Waits for orders and invoices that are being created for this customer, so the re-check below sees them.
        await lockCustomerRow(tx, tenantId, customerId);

        await tx.customer.updateMany({
          where: { id: customerId, tenant_id: tenantId },
          data: withPhoneDigits({
            company_name: null,
            first_name: 'Anonymisiert',
            last_name: 'Kunde',
            email: null,
            phone: null,
            vat_id: null,
            address_street: null,
            address_zip: null,
            address_city: null,
            salutation: null,
            title: null,
            title_suffix: null,
            letter_salutation: null,
            block_reason: null,
            legacy_restricted_reason: null,
            payment_terms_text: null,
            contact_email_ok: false,
            erasure_requested_at: null,
            erasure_requested_by_user_id: null,
            erasure_response_due_at: null,
            erasure_response_completed_at: null,
            custom_fields: {},
          }),
        });

        // The customer update above holds the row lock until commit, so a concurrent erase that finished first is
        // visible here; roll back this attempt instead of writing a second erasure row.
        if (await this.isCustomerErased(tenantId, customerId, tx)) {
          throw new CustomerAlreadyErasedError();
        }

        // Re-check inside the transaction so a concurrently created open invoice/order cannot slip through.
        const txBlockers = await collectCustomerErasureBlockers(
          tx,
          tenantId,
          customerId,
        );
        if (txBlockers.blocked) {
          throw buildErasureBlockedException(txBlockers);
        }

        // Open signature requests end here; a new one for this customer is refused afterwards (AUT-2818).
        await this.signatureRequests.cancelOpenInTx(
          tx,
          { tenantId, customerId },
          'CUSTOMER_ERASED',
          signatureActorId,
        );
        await anonymizeBookingRequests(
          tx,
          tenantId,
          customerId,
          existing.email,
        );
        await anonymizeImportRows(tx, tenantId, customerId);

        await tx.customerContactPoint.updateMany({
          where: { tenant_id: tenantId, customer_id: customerId },
          data: {
            encrypted_address: 'ERASED',
            is_current: false,
          },
        });

        await tx.customerCommunicationState.updateMany({
          where: { tenant_id: tenantId, customer_id: customerId },
          data: {
            processing_status: CustomerCommunicationProcessingStatus.TOMBSTONED,
          },
        });

        await tx.customerNote.deleteMany({
          where: {
            tenant_id: tenantId,
            customer_id: customerId,
            legal_hold: false,
            retention_class: CustomerNoteRetentionClass.OPERATIONAL,
          },
        });

        await tx.customerNote.updateMany({
          where: {
            tenant_id: tenantId,
            customer_id: customerId,
            OR: [
              { legal_hold: true },
              { retention_class: CustomerNoteRetentionClass.CLAIMS_3Y },
            ],
          },
          data: {
            erasure_restricted: true,
            pinned: false,
          },
        });

        await this.auditService.recordTenantMutation(
          {
            entityType: 'Customer',
            entityId: customerId,
            action: AuditLogAction.UPDATE,
            actorUserId,
            source: GDPR_ERASURE_AUDIT_SOURCE,
            after: { erased: true },
            redactedFields: [...ERASED_CUSTOMER_FIELDS],
          },
          tx,
        );
      })
      .then(
        () => false,
        (error: unknown) => {
          if (error instanceof CustomerAlreadyErasedError) return true;
          throw error;
        },
      );

    return { id: customerId, erased: true, already_erased: alreadyErased };
  }

  /**
   * Returns current GDPR erasure eligibility, open blockers, request dates, and open tasks (AUT-2819).
   */
  async getCustomerErasureStatus(
    customerId: string,
  ): Promise<CustomerErasureStatusResult> {
    assertTenantAdmin(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    return this.buildErasureStatus(tenantId, customerId);
  }

  /**
   * Records a GDPR erasure request ("Löschung vormerken"): stores request date,
   * locks marketing immediately (ERASURE_PENDING + privacy_objection/mail_stop),
   * and creates the 1-month "Antwort an den Kunden" task (AUT-2819).
   */
  async requestCustomerErasure(
    customerId: string,
  ): Promise<CustomerErasureStatusResult> {
    assertTenantAdmin(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const actorUserId =
      this.tenantContext.getAuthenticatedUser()?.userId ?? null;

    const existing = await this.prisma.customer.findFirst({
      where: { id: customerId, tenant_id: tenantId },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException(`Customer with ID ${customerId} not found`);
    }

    await this.prisma.$transaction(async (tx) => {
      // Read under the row lock: a concurrent erase must not get its data written back, and a second request
      // must not move the request date or write a second audit row.
      await lockCustomerRow(tx, tenantId, customerId);
      if (await this.isCustomerErased(tenantId, customerId, tx)) return;
      const current = await tx.customer.findFirst({
        where: { id: customerId, tenant_id: tenantId },
        select: {
          custom_fields: true,
          erasure_requested_at: true,
          erasure_response_due_at: true,
          erasure_requested_by_user_id: true,
        },
      });
      if (!current) {
        throw new NotFoundException(`Customer with ID ${customerId} not found`);
      }

      const requestedAt = current.erasure_requested_at ?? new Date();
      const dueAt =
        current.erasure_response_due_at ?? addOneCalendarMonth(requestedAt);
      const requestedBy = current.erasure_requested_by_user_id ?? actorUserId;

      await tx.customer.updateMany({
        where: { id: customerId, tenant_id: tenantId },
        data: {
          erasure_requested_at: requestedAt,
          erasure_response_due_at: dueAt,
          erasure_requested_by_user_id: requestedBy,
          custom_fields: withMarketingContactFlags(current.custom_fields, {
            privacyObjection: true,
            mailStop: true,
          }) as Prisma.InputJsonValue,
        },
      });

      const legalEntities = await tx.legalEntity.findMany({
        where: { tenant_id: tenantId },
        select: { id: true },
      });

      for (const le of legalEntities) {
        await tx.customerCommunicationState.upsert({
          where: {
            tenant_id_controller_legal_entity_id_customer_id: {
              tenant_id: tenantId,
              controller_legal_entity_id: le.id,
              customer_id: customerId,
            },
          },
          create: {
            tenant_id: tenantId,
            controller_legal_entity_id: le.id,
            customer_id: customerId,
            processing_status:
              CustomerCommunicationProcessingStatus.ERASURE_PENDING,
            revision: 1,
          },
          update: {
            processing_status:
              CustomerCommunicationProcessingStatus.ERASURE_PENDING,
            revision: { increment: 1 },
          },
        });
      }

      if (!current.erasure_requested_at) {
        await this.auditService.recordTenantMutation(
          {
            entityType: 'Customer',
            entityId: customerId,
            action: AuditLogAction.UPDATE,
            actorUserId,
            source: 'customer.erasure_request',
            after: {
              erasure_requested_at: requestedAt.toISOString(),
              erasure_response_due_at: dueAt.toISOString(),
              marketing_locked: true,
            },
          },
          tx,
        );
      }
    });

    return this.buildErasureStatus(tenantId, customerId);
  }

  /**
   * Marks the "Antwort an den Kunden" task as completed (AUT-2819).
   */
  async completeErasureResponseTask(
    customerId: string,
  ): Promise<CustomerErasureStatusResult> {
    assertTenantAdmin(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const actorUserId =
      this.tenantContext.getAuthenticatedUser()?.userId ?? null;

    const existing = await this.prisma.customer.findFirst({
      where: { id: customerId, tenant_id: tenantId },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException(`Customer with ID ${customerId} not found`);
    }

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      // The condition is part of the write, so a repeated or parallel call writes no second audit row.
      const updated = await tx.customer.updateMany({
        where: {
          id: customerId,
          tenant_id: tenantId,
          erasure_requested_at: { not: null },
          erasure_response_completed_at: null,
        },
        data: { erasure_response_completed_at: now },
      });
      if (updated.count === 0) return;
      await this.auditService.recordTenantMutation(
        {
          entityType: 'Customer',
          entityId: customerId,
          action: AuditLogAction.UPDATE,
          actorUserId,
          source: 'customer.erasure_response_complete',
          after: { erasure_response_completed_at: now.toISOString() },
        },
        tx,
      );
    });

    return this.buildErasureStatus(tenantId, customerId);
  }

  private async buildErasureStatus(
    tenantId: string,
    customerId: string,
  ): Promise<CustomerErasureStatusResult> {
    const customer = await this.prisma.customer.findFirst({
      where: { id: customerId, tenant_id: tenantId },
      select: {
        id: true,
        address_country: true,
        erasure_requested_at: true,
        erasure_response_due_at: true,
        erasure_response_completed_at: true,
      },
    });
    if (!customer) {
      throw new NotFoundException(`Customer with ID ${customerId} not found`);
    }

    const erased = await this.isCustomerErased(tenantId, customerId);
    const blockers = erased
      ? emptyBlockerSummary()
      : await collectCustomerErasureBlockers(this.prisma, tenantId, customerId);

    const requested = customer.erasure_requested_at != null;
    const state = resolveErasureWorkflowState(
      erased,
      requested,
      blockers.blocked,
    );
    const tasks = buildErasureTasks(
      erased,
      requested,
      blockers.blocked,
      customer.erasure_response_due_at,
      customer.erasure_response_completed_at,
    );

    const countryIso = (customer.address_country ?? 'AT').toUpperCase();
    const retentionYears = countryIso === 'DE' ? 8 : 7;

    return {
      customerId,
      state,
      erased,
      erasureRequestedAt: customer.erasure_requested_at?.toISOString() ?? null,
      erasureResponseDueAt:
        customer.erasure_response_due_at?.toISOString() ?? null,
      erasureResponseCompletedAt:
        customer.erasure_response_completed_at?.toISOString() ?? null,
      countryIso,
      retentionYears,
      blockers,
      tasks,
    };
  }

  /** True once a GDPR_ERASURE audit row exists for the customer (the customer table has no erased flag). */
  private async isCustomerErased(
    tenantId: string,
    customerId: string,
    client: Pick<PrismaService, 'auditLog'> = this.prisma,
  ): Promise<boolean> {
    const row = await client.auditLog.findFirst({
      where: {
        tenant_id: tenantId,
        entity_type: 'Customer',
        entity_id: customerId,
        source: GDPR_ERASURE_AUDIT_SOURCE,
      },
      select: { id: true },
    });
    return row !== null;
  }
}

export type CustomerErasureWorkflowState =
  'ELIGIBLE' | 'BLOCKED' | 'PENDING_BLOCKED' | 'READY_FOR_ERASURE' | 'ERASED';

export interface CustomerErasureTask {
  kind: 'REPLY_TO_CUSTOMER' | 'ERASURE_READY_FOR_CONFIRMATION';
  dueAt: string | null;
  completedAt: string | null;
}

export interface CustomerErasureStatusResult {
  customerId: string;
  state: CustomerErasureWorkflowState;
  erased: boolean;
  erasureRequestedAt: string | null;
  erasureResponseDueAt: string | null;
  erasureResponseCompletedAt: string | null;
  countryIso: string;
  retentionYears: number;
  blockers: ErasureBlockerSummary;
  tasks: CustomerErasureTask[];
}

async function lockCustomerRow(
  tx: Prisma.TransactionClient,
  tenantId: string,
  customerId: string,
): Promise<void> {
  // eslint-disable-next-line no-restricted-syntax -- tenant-qualified customer row lock (FOR UPDATE) for GDPR erasure.
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM customers WHERE id = ${customerId} AND tenant_id = ${tenantId} FOR UPDATE`,
  );
}

function buildErasureBlockedException(summary: ErasureBlockerSummary) {
  return new ConflictException({
    code: CUSTOMER_ERASURE_BLOCKED_CODE,
    message:
      'Customer cannot be erased while open receivables, credits, orders, or warranty claims exist.',
    count: summary.totalCount,
    totalAmount: summary.totalAmount,
    currency: summary.currency,
    blockers: summary.items,
    countsByCategory: summary.countsByCategory,
  });
}

/** One calendar month after the Vienna day of the request, at noon UTC so it shows as that day. */
export function addOneCalendarMonth(date: Date): Date {
  const [year, month, day] = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Vienna',
  })
    .format(date)
    .split('-')
    .map(Number) as [number, number, number];
  // `month` is 1-based, so it is the zero-based index of the following month.
  const daysInTargetMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(day, daysInTargetMonth), 12));
}

function emptyBlockerSummary(): ErasureBlockerSummary {
  return {
    blocked: false,
    totalCount: 0,
    totalAmount: '0.00',
    currency: 'EUR',
    items: [],
    countsByCategory: {},
  };
}

function resolveErasureWorkflowState(
  erased: boolean,
  requested: boolean,
  blocked: boolean,
): CustomerErasureWorkflowState {
  if (erased) return 'ERASED';
  if (requested) return blocked ? 'PENDING_BLOCKED' : 'READY_FOR_ERASURE';
  return blocked ? 'BLOCKED' : 'ELIGIBLE';
}

function buildErasureTasks(
  erased: boolean,
  requested: boolean,
  blocked: boolean,
  dueAt: Date | null,
  completedAt: Date | null,
): CustomerErasureTask[] {
  if (erased || !requested) return [];
  const tasks: CustomerErasureTask[] = [];
  if (!completedAt) {
    tasks.push({
      kind: 'REPLY_TO_CUSTOMER',
      dueAt: dueAt?.toISOString() ?? null,
      completedAt: null,
    });
  }
  if (!blocked) {
    tasks.push({
      kind: 'ERASURE_READY_FOR_CONFIRMATION',
      dueAt: null,
      completedAt: null,
    });
  }
  return tasks;
}
