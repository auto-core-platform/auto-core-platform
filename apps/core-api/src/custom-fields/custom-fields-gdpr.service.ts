import { assertNotWalkInCustomer } from '../customer/walk-in-customer.js';
import {
  BadRequestException,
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
import { PdfStorage } from '../common/pdf/pdf-storage.js';
import { GDPR_ERASURE_AUDIT_SOURCE } from '../audit/audit-erased-customers.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { auditEntityTypeSpellings } from '../audit/audit-entity-type.util.js';
import { assertTenantAdmin } from '../site/site.authorization.js';
import {
  REVEAL_CUSTOMER_PHONES,
  customerPhones,
  toPhoneColumns,
} from '../customer/customer-phones.js';
import {
  MARKETING_FLAGS,
  withMarketingFlagSet,
} from '../customer/customer-marketing-flags.js';
import { SignatureRequestService } from '../signature/signature-request.service.js';
import {
  anonymizeBookingRequests,
  anonymizeImportRows,
  anonymizeSalesDeliveries,
  anonymizeVehicleOrderTexts,
  clearOrderCallbackPhones,
  clearOrderCustomFields,
  clearUnsignedRepairOrders,
} from './customer-erasure-residue.js';
import {
  assertNoCustomerErasureBlockers,
  collectCustomerErasureBlockers,
  emptyErasureBlockerSummary,
  type ErasureBlockerSummary,
} from './customer-erasure-blockers.js';
import { viennaToday } from '../finance/receivables/receivables-bucket.js';
import { lockSingleTenantTableRow } from '../purchase/purchase-lock.helpers.js';
import { fetchArt15LinkedRecords } from './art15-linked-records.js';
import { discloseOrder } from './art15-booking-requests.js';
import { getLoanerNow } from '../loaner-vehicles/loaner-clock.js';
import { eraseCustomerLoanerData } from '../loaner-vehicles/loaner-erasure.helpers.js';
import { eraseCustomerTestDrives } from '../vehicle-stock/test-drive/vehicle-test-drive.data.js';
import { asPlainRecord } from './custom-fields.validation.js';
import {
  ERASED_FIRST_NAME,
  ERASED_LAST_NAME,
  REFILLED_CUSTOMER_SELECT,
  refilledCustomerFields,
} from './customer-erasure-refilled.js';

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
  'phone_kind',
  'phone_note',
  'further_phones',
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
    private readonly pdfStorage: PdfStorage,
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
          omit: REVEAL_CUSTOMER_PHONES,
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

    const workshopOrderDefs = new Map(
      definitions
        .filter((d) => d.entity === CustomFieldEntity.WORKSHOP_ORDER)
        .map((d) => [d.key, d]),
    );

    return {
      customer,
      phoneNumbers: customerPhones(customer),
      workshopOrderDefs,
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

  private async fetchCustomerFieldHistory(
    tenantId: string,
    customerId: string,
  ) {
    const row = await this.prisma.customer.findFirst({
      where: { id: customerId, tenant_id: tenantId },
      select: { field_history: true },
    });
    return row?.field_history ?? [];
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
      tasks,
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
          abort_reason: true,
          workshop_note: true,
          scheduled_start_at: true,
          scheduled_end_at: true,
          pickup_promised_at: true,
          callback_phone: true,
          custom_fields: true,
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
      this.prisma.staffTask.findMany({
        where: { tenant_id: tenantId, customer_id: customerId },
        select: {
          id: true,
          kind: true,
          status: true,
          text: true,
          due_on: true,
          due_time: true,
          result: true,
          created_at: true,
          completed_at: true,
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
        storage: this.pdfStorage,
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
        phone_numbers: portable.phoneNumbers,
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
        payment_mode: customer.payment_mode,
        credit_limit: customer.credit_limit,
        parts_discount_percent: customer.parts_discount_percent,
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
      workshop_orders: workshopOrders.map(({ custom_fields, ...order }) => ({
        ...discloseOrder(order, customer, linked.withheldPhones.get(order.id)),
        custom_fields: this.mapCustomFieldEntries(
          custom_fields,
          portable.workshopOrderDefs,
        ),
      })),
      invoices,
      customer_notes: customerNotes,
      tasks,
      vehicle_roles: vehicleRoles,
      change_history: changeHistory,
      // AUT-4447: the old values the customer history keeps.
      previous_values: await this.fetchCustomerFieldHistory(
        tenantId,
        customerId,
      ),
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
        phone_numbers: portable.phoneNumbers,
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
   * Refuses erasure while anything of {@link collectCustomerErasureBlockers} is open (AUT-2819).
   */
  async eraseCustomerPersonalData(
    customerId: string,
    options: { confirmOpenReservations?: boolean } = {},
  ) {
    const { tenantId, actorUserId, existing } =
      await this.requireErasureCustomer(customerId);

    // A second erase is a no-op: no write and no audit row (AUT-2665). A record filled again is erased again (AUT-4698).
    if ((await this.erasureRecordState(tenantId, customerId)) === 'ERASED') {
      return { id: customerId, erased: true, already_erased: true };
    }

    await assertNoCustomerErasureBlockers(this.prisma, tenantId, customerId);
    assertErasureReplySent(existing);

    const signatureActorId = await this.findActorRowId(tenantId, actorUserId);

    const alreadyErased = await this.prisma
      .$transaction(async (tx) => {
        // Vehicle rows first: a vehicle PATCH locks its row and then the customer row (FK check), so erasing the
        // customer row before the vehicles lets both transactions wait on each other (deadlock).
        await tx.vehicle.updateMany({
          where: { tenant_id: tenantId, customer_id: customerId },
          data: { custom_fields: {} },
        });
        // Before the customer row for the same reason: a custom field save locks its order first.
        await clearOrderCustomFields(tx, tenantId, customerId);

        // Waits for orders and invoices that are being created for this customer, so the re-check below sees them.
        await lockSingleTenantTableRow(tx, 'customers', tenantId, customerId);
        const locked = await tx.customer.findFirst({
          where: { id: customerId, tenant_id: tenantId },
          select: {
            email: true,
            erasure_requested_at: true,
            erasure_response_completed_at: true,
          },
        });
        assertErasureReplySent(locked);

        // The row lock makes a concurrent erase that finished first visible here; roll back this attempt instead of
        // writing a second erasure row.
        if (
          (await this.erasureRecordState(tenantId, customerId, tx)) === 'ERASED'
        ) {
          throw new CustomerAlreadyErasedError();
        }

        // AUT-4292: the endpoint and buyer reference of the recipient records are personal data.
        await tx.eInvoiceRecipientRequirement.updateMany({
          where: { tenant_id: tenantId, customer_id: customerId },
          data: {
            electronic_address: null,
            electronic_address_scheme: null,
            buyer_reference: null,
          },
        });

        // AUT-3332: the delivery history stays, the address it went to does not.
        await tx.invoiceDelivery.updateMany({
          where: {
            tenant_id: tenantId,
            invoice: { tenant_id: tenantId, customer_id: customerId },
          },
          data: { recipient_email: null },
        });

        await tx.customer.updateMany({
          where: { id: customerId, tenant_id: tenantId },
          data: {
            company_name: null,
            first_name: ERASED_FIRST_NAME,
            last_name: ERASED_LAST_NAME,
            email: null,
            ...toPhoneColumns([]),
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
            field_history: Prisma.DbNull,
          },
        });

        // Re-check under the row lock: an invoice, order, stored tyre set (AUT-4169) or loaner hand-over that was
        // created meanwhile rolls the anonymisation back.
        await assertNoCustomerErasureBlockers(tx, tenantId, customerId);

        // Refuses open reservations until they are confirmed; keeps the driver data for authority inquiries (AUT-3987).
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

        // AUT-3595: "who drove" on a test drive is kept like a loaner driver.
        await eraseCustomerTestDrives(tx, {
          tenantId,
          customerId,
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
          locked?.email ?? null,
          existing,
        );
        await anonymizeImportRows(tx, tenantId, customerId);
        await anonymizeVehicleOrderTexts(tx, tenantId, customerId);
        await clearOrderCallbackPhones(tx, tenantId, customerId);
        await clearUnsignedRepairOrders(tx, tenantId, customerId);
        await anonymizeSalesDeliveries(tx, tenantId, customerId);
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

        await tx.customerCommunicationState.updateMany({
          where: { tenant_id: tenantId, customer_id: customerId },
          data: {
            processing_status: CustomerCommunicationProcessingStatus.TOMBSTONED,
          },
        });

        // AUT-4521: task texts about the customer are working notes without a retention duty.
        await tx.staffTask.deleteMany({
          where: { tenant_id: tenantId, customer_id: customerId },
        });

        // AUT-4207: notes of collection calls are working notes without a retention duty.
        await tx.customerCollectionContact.deleteMany({
          where: { tenant_id: tenantId, customer_id: customerId },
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
   * Records a GDPR erasure request ("Löschung vormerken"): stores the receipt date and the
   * one-month reply deadline and locks marketing through privacy_objection/mail_stop. The
   * processing status stays ACTIVE, so order communication keeps working (AUT-2819).
   */
  async requestCustomerErasure(
    customerId: string,
    receivedOn?: string,
  ): Promise<CustomerErasureStatusResult> {
    const { tenantId, actorUserId } =
      await this.requireErasureCustomer(customerId);
    const receivedAt = receivedOn ? parseReceivedOn(receivedOn) : null;
    const actorRowId = await this.findActorRowId(tenantId, actorUserId);

    await this.prisma.$transaction(async (tx) => {
      // Read under the row lock: a concurrent erase must not get its data written back, and a second request
      // must not move the request date or write a second audit row.
      await lockSingleTenantTableRow(tx, 'customers', tenantId, customerId);
      if (
        (await this.erasureRecordState(tenantId, customerId, tx)) === 'ERASED'
      ) {
        return;
      }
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

      // The one-month period counts from receipt, which can lie before the day it is recorded.
      const requestedAt =
        current.erasure_requested_at ?? receivedAt ?? new Date();
      const dueAt =
        current.erasure_response_due_at ?? addOneCalendarMonth(requestedAt);
      const requestedBy = current.erasure_requested_by_user_id ?? actorUserId;

      await tx.customer.updateMany({
        where: { id: customerId, tenant_id: tenantId },
        data: {
          erasure_requested_at: requestedAt,
          erasure_response_due_at: dueAt,
          erasure_requested_by_user_id: requestedBy,
          custom_fields: MARKETING_FLAGS.reduce<Record<string, unknown>>(
            (fields, flag) =>
              withMarketingFlagSet(fields, flag, {
                origin: 'PERSON',
                at: new Date(),
                by: actorRowId,
              }),
            asPlainRecord(current.custom_fields),
          ) as Prisma.InputJsonObject,
        },
      });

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
    const { tenantId, actorUserId } =
      await this.requireErasureCustomer(customerId);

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

  /** Signature events and marketing flags reference users.id; the token carries the Firebase uid. */
  private async findActorRowId(
    tenantId: string,
    firebaseUid: string | null,
  ): Promise<string | null> {
    if (!firebaseUid) return null;
    const user = await this.prisma.user.findFirst({
      where: { firebaseUid, active_tenant_id: tenantId },
      select: { id: true },
    });
    return user?.id ?? null;
  }

  private async requireErasureCustomer(customerId: string) {
    assertTenantAdmin(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const actorUserId =
      this.tenantContext.getAuthenticatedUser()?.userId ?? null;

    const existing = await this.prisma.customer.findFirst({
      where: { id: customerId, tenant_id: tenantId },
      select: {
        id: true,
        company_name: true,
        first_name: true,
        last_name: true,
        address_street: true,
        address_zip: true,
        address_city: true,
        address_country: true,
        erasure_requested_at: true,
        erasure_response_completed_at: true,
        is_walk_in: true,
      },
    });
    if (!existing) {
      throw new NotFoundException(`Customer with ID ${customerId} not found`);
    }
    assertNotWalkInCustomer(existing);
    return { tenantId, actorUserId, existing };
  }

  private async buildErasureStatus(
    tenantId: string,
    customerId: string,
  ): Promise<CustomerErasureStatusResult> {
    const customer = await this.prisma.customer.findFirst({
      where: { id: customerId, tenant_id: tenantId },
      select: {
        id: true,
        erasure_requested_at: true,
        erasure_response_due_at: true,
        erasure_response_completed_at: true,
      },
    });
    if (!customer) {
      throw new NotFoundException(`Customer with ID ${customerId} not found`);
    }

    const recordState = await this.erasureRecordState(tenantId, customerId);
    const erased = recordState === 'ERASED';
    const blockers = erased
      ? emptyErasureBlockerSummary()
      : await collectCustomerErasureBlockers(this.prisma, tenantId, customerId);

    const requested = customer.erasure_requested_at != null;
    const replied = customer.erasure_response_completed_at != null;
    const state = resolveErasureWorkflowState(
      erased,
      requested,
      blockers.blocked,
      replied,
    );
    const tasks = buildErasureTasks(
      erased,
      requested,
      blockers.blocked,
      customer.erasure_response_due_at,
      customer.erasure_response_completed_at,
    );

    return {
      customerId,
      state,
      erased,
      dataReturned: recordState === 'REFILLED',
      erasureRequestedAt: customer.erasure_requested_at?.toISOString() ?? null,
      erasureResponseDueAt:
        customer.erasure_response_due_at?.toISOString() ?? null,
      erasureResponseCompletedAt:
        customer.erasure_response_completed_at?.toISOString() ?? null,
      blockers,
      tasks,
    };
  }

  /**
   * NONE without a GDPR_ERASURE audit row (the customer table has no erased flag). An erased record that holds data
   * again is REFILLED (AUT-4698).
   */
  private async erasureRecordState(
    tenantId: string,
    customerId: string,
    client: Pick<PrismaService, 'auditLog' | 'customer'> = this.prisma,
  ): Promise<'NONE' | 'ERASED' | 'REFILLED'> {
    const row = await client.auditLog.findFirst({
      where: {
        tenant_id: tenantId,
        entity_type: 'Customer',
        entity_id: customerId,
        source: GDPR_ERASURE_AUDIT_SOURCE,
      },
      select: { id: true },
    });
    if (row === null) return 'NONE';
    const stored = await client.customer.findFirst({
      where: { id: customerId, tenant_id: tenantId },
      select: REFILLED_CUSTOMER_SELECT,
    });
    return stored && refilledCustomerFields(stored).length > 0
      ? 'REFILLED'
      : 'ERASED';
  }
}

export type CustomerErasureWorkflowState =
  | 'ELIGIBLE'
  | 'BLOCKED'
  | 'PENDING_BLOCKED'
  | 'PENDING_REPLY'
  | 'READY_FOR_ERASURE'
  | 'ERASED';

export interface CustomerErasureTask {
  kind: 'REPLY_TO_CUSTOMER' | 'ERASURE_READY_FOR_CONFIRMATION';
  dueAt: string | null;
  completedAt: string | null;
}

export interface CustomerErasureStatusResult {
  customerId: string;
  state: CustomerErasureWorkflowState;
  erased: boolean;
  /** AUT-4698: erased before, but holds data again; a new erasure really runs. */
  dataReturned: boolean;
  erasureRequestedAt: string | null;
  erasureResponseDueAt: string | null;
  erasureResponseCompletedAt: string | null;
  blockers: ErasureBlockerSummary;
  tasks: CustomerErasureTask[];
}

/** A recorded request must be answered first: the erasure removes the address the reply goes to. */
function assertErasureReplySent(
  customer: {
    erasure_requested_at?: Date | null;
    erasure_response_completed_at?: Date | null;
  } | null,
): void {
  if (
    customer?.erasure_requested_at &&
    !customer.erasure_response_completed_at
  ) {
    throw new ConflictException({
      code: 'CUSTOMER_ERASURE_REPLY_PENDING',
      message: 'Reply to the customer before erasing their data.',
    });
  }
}

/** The GDPR applies from this day, so an earlier receipt day is a typing error. */
const EARLIEST_RECEIVED_ON = '2018-05-25';

/** Receipt day of the request at noon UTC; today in Vienna at the latest. */
function parseReceivedOn(receivedOn: string): Date {
  if (receivedOn < EARLIEST_RECEIVED_ON) {
    throw new BadRequestException({
      code: 'DATE_INVALID',
      message: 'The receipt date is too old.',
    });
  }
  if (receivedOn > viennaToday()) {
    throw new BadRequestException({
      code: 'CUSTOMER_ERASURE_RECEIVED_IN_FUTURE',
      message: 'The receipt date must not lie in the future.',
    });
  }
  return new Date(`${receivedOn}T12:00:00.000Z`);
}

/** One calendar month after the Vienna day of the request, at noon UTC so it shows as that day. */
export function addOneCalendarMonth(date: Date): Date {
  const [year, month, day] = viennaToday(date).split('-').map(Number) as [
    number,
    number,
    number,
  ];
  // `month` is 1-based, so it is the zero-based index of the following month.
  const daysInTargetMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(day, daysInTargetMonth), 12));
}

function resolveErasureWorkflowState(
  erased: boolean,
  requested: boolean,
  blocked: boolean,
  replied: boolean,
): CustomerErasureWorkflowState {
  if (erased) return 'ERASED';
  if (!requested) return blocked ? 'BLOCKED' : 'ELIGIBLE';
  if (blocked) return 'PENDING_BLOCKED';
  return replied ? 'READY_FOR_ERASURE' : 'PENDING_REPLY';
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
  if (!blocked && completedAt) {
    tasks.push({
      kind: 'ERASURE_READY_FOR_CONFIRMATION',
      dueAt: null,
      completedAt: null,
    });
  }
  return tasks;
}
