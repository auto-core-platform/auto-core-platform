import { Injectable, NotFoundException } from '@nestjs/common';
import {
  AuditLogAction,
  CustomFieldEntity,
  CustomerNoteRetentionClass,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { GDPR_ERASURE_AUDIT_SOURCE } from '../audit/audit-erased-customers.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { auditEntityTypeSpellings } from '../audit/audit-entity-type.util.js';
import { assertTenantAdmin } from '../site/site.authorization.js';
import { withPhoneDigits } from '../customer/customer-phone.util.js';
import { SignatureRequestService } from '../signature/signature-request.service.js';
import {
  anonymizeBookingRequests,
  anonymizeImportRows,
} from './customer-erasure-residue.js';
import { assertNoStoredTyreSets } from './customer-erasure-tyre-sets.js';
import { fetchArt15LinkedRecords } from './art15-linked-records.js';
import { discloseOrder } from './art15-booking-requests.js';
import { getLoanerNow } from '../loaner-vehicles/loaner-clock.js';
import { eraseCustomerLoanerData } from '../loaner-vehicles/loaner-erasure.helpers.js';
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
          cancel_reason: true,
          cancelled_at: true,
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
          scheduled_start_at: true,
          scheduled_end_at: true,
          pickup_promised_at: true,
          callback_phone: true,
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
    const linked = await fetchArt15LinkedRecords(
      {
        prisma: this.prisma,
        tenantId,
        customerId,
        siteIds: tenantSiteIds,
      },
      customer,
    );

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
        default_bill_to_customer_id: customer.default_bill_to_customer_id,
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
      // Another requester's details on the customer's order are not disclosed (Art. 15(4)).
      workshop_orders: workshopOrders.map((order) =>
        discloseOrder(order, customer, linked.withheldPhones.get(order.id)),
      ),
      invoices,
      customer_notes: customerNotes,
      vehicle_roles: vehicleRoles,
      change_history: changeHistory,
      ...linked.sections,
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
   */
  async eraseCustomerPersonalData(
    customerId: string,
    options: { confirmOpenReservations?: boolean } = {},
  ) {
    assertTenantAdmin(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const actorUserId =
      this.tenantContext.getAuthenticatedUser()?.userId ?? null;

    const existing = await this.prisma.customer.findFirst({
      where: { id: customerId, tenant_id: tenantId },
      select: {
        id: true,
        email: true,
        company_name: true,
        first_name: true,
        last_name: true,
        address_street: true,
        address_zip: true,
        address_city: true,
        address_country: true,
      },
    });
    if (!existing) {
      throw new NotFoundException(`Customer with ID ${customerId} not found`);
    }

    // A second erase is a no-op: no write and no audit row (AUT-2665).
    if (await this.isCustomerErased(tenantId, customerId)) {
      return { id: customerId, erased: true, already_erased: true };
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
            custom_fields: {},
          }),
        });

        // The customer update above holds the row lock until commit, so a concurrent erase that finished first is
        // visible here; roll back this attempt instead of writing a second erasure row.
        if (await this.isCustomerErased(tenantId, customerId, tx)) {
          throw new CustomerAlreadyErasedError();
        }

        // Rolls the anonymisation back while wheels of the customer are still in storage (AUT-4169).
        await assertNoStoredTyreSets(tx, tenantId, customerId);

        // Refuses while a loaner is out; keeps the driver data for authority inquiries (AUT-3987).
        await eraseCustomerLoanerData(tx, {
          tenantId,
          customerId,
          driver: {
            company_name: existing.company_name,
            first_name: existing.first_name,
            last_name: existing.last_name,
            address_street: existing.address_street,
            address_zip: existing.address_zip,
            address_city: existing.address_city,
            address_country: existing.address_country,
          },
          confirmOpenReservations: options.confirmOpenReservations === true,
          now: getLoanerNow(),
        });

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
        // Records merged into this one (AUT-2821): their import rows and older log entries are erased with it.
        const merged = await tx.customerMerge.findMany({
          where: { tenant_id: tenantId, target_customer_id: customerId },
          select: { source_customer_id: true },
        });
        for (const { source_customer_id: mergedId } of merged) {
          await anonymizeImportRows(tx, tenantId, mergedId);
          await this.auditService.recordTenantMutation(
            {
              entityType: 'Customer',
              entityId: mergedId,
              action: AuditLogAction.UPDATE,
              actorUserId,
              source: GDPR_ERASURE_AUDIT_SOURCE,
              after: { erased: true },
              redactedFields: [...ERASED_CUSTOMER_FIELDS],
            },
            tx,
          );
        }

        await tx.customerContactPoint.updateMany({
          where: { tenant_id: tenantId, customer_id: customerId },
          data: {
            encrypted_address: 'ERASED',
            is_current: false,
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
