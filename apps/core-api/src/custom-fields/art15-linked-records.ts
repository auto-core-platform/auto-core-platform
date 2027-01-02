import type { PrismaService } from '../prisma/prisma.service.js';
import { toLegacyDetail } from '../legacy-document/legacy-document.mapper.js';
import { fetchBookingRequests } from './art15-booking-requests.js';
import {
  fetchCustomerEmails,
  fetchImportRecords,
} from './art15-entity-records.js';
import { fetchArt15VehicleOrders } from './art15-vehicle-orders.js';
import type { PdfStorage } from '../common/pdf/pdf-storage.js';
import type { RequesterCustomer } from '../online-booking/online-booking-requester.js';

/**
 * Art. 15 sections for the records linked to a customer (AUT-4414). Every query is limited to the tenant and
 * selects its columns: internal cost figures, storage keys and token hashes are never part of the package.
 * No query has a row limit.
 */
type Scope = {
  prisma: PrismaService;
  storage: Pick<PdfStorage, 'getPdfStream'>;
  tenantId: string;
  customerId: string;
  /** Every site of the tenant: the export is not limited to the active site. */
  siteIds: string[];
};

const FOLLOW_UPS = {
  select: { outcome: true, note: true, follow_up_on: true, created_at: true },
} as const;

async function fetchLegacyDocuments({ prisma, tenantId, customerId }: Scope) {
  const documents = await prisma.legacyDocument.findMany({
    where: {
      tenant_id: tenantId,
      OR: [{ customer_id: customerId }, { bill_to_customer_id: customerId }],
    },
    include: {
      lines: { where: { tenant_id: tenantId }, orderBy: { line_no: 'asc' } },
    },
    orderBy: { doc_date: 'asc' },
  });
  return documents.map((document) => ({
    ...toLegacyDetail(document, document.lines),
    remaining_amount: document.remaining_amount,
    due_date: document.due_date,
    instalment_due_date: document.instalment_due_date,
    superseded: document.superseded_by_run_id !== null,
  }));
}

function fetchCreditNotes({ prisma, tenantId, customerId }: Scope) {
  return prisma.creditNote.findMany({
    where: {
      tenant_id: tenantId,
      original_invoice: { customer_id: customerId },
    },
    select: {
      id: true,
      credit_number: true,
      status: true,
      date: true,
      reason: true,
      total_net: true,
      total_tax: true,
      total_gross: true,
      original_invoice: { select: { id: true, invoice_number: true } },
      items: {
        where: { tenant_id: tenantId },
        select: {
          quantity: true,
          original_invoice_item: {
            select: { description: true, unit_price: true, tax_rate: true },
          },
        },
      },
    },
    orderBy: { date: 'asc' },
  });
}

async function fetchPayments({ prisma, tenantId, customerId }: Scope) {
  const payments = await prisma.payment.findMany({
    where: { tenant_id: tenantId, invoice: { customer_id: customerId } },
    select: {
      id: true,
      invoice: { select: { id: true, invoice_number: true } },
      status: true,
      method: true,
      amount: true,
      currency: true,
      createdAt: true,
      external_receipt_number: true,
      external_receipt_date: true,
      transfer_date: true,
      transfer_reference: true,
      reversed_at: true,
      reversal_reason: true,
      bank_transaction: {
        select: {
          booking_date: true,
          remitter_name: true,
          remitter_iban_last4: true,
          reference_text: true,
          collective_count: true,
        },
      },
    },
    orderBy: { createdAt: 'asc' },
  });
  // A collective bank transaction covers several payers, so its details are not this customer's alone.
  return payments.map(({ bank_transaction, ...payment }) => ({
    ...payment,
    bank_transaction:
      (bank_transaction?.collective_count ?? 1) > 1 ? null : bank_transaction,
  }));
}

/** AUT-4237: rests and bad debts written off on the customer's invoices; storage keys and staff stay out. */
function fetchInvoiceWriteOffs({ prisma, tenantId, customerId }: Scope) {
  return prisma.invoiceWriteOff.findMany({
    where: { tenant_id: tenantId, invoice: { customer_id: customerId } },
    select: {
      invoice: { select: { id: true, invoice_number: true } },
      reason: true,
      amount: true,
      net: true,
      tax: true,
      fee_amount: true,
      booked_on: true,
      uncollectible_on: true,
      reversed_on: true,
      evidence_file_name: true,
    },
    orderBy: { createdAt: 'asc' },
  });
}

function fetchTyreSets({ prisma, tenantId, customerId }: Scope) {
  return prisma.tyreSet.findMany({
    where: { tenant_id: tenantId, customer_id: customerId },
    select: {
      id: true,
      number: true,
      label: true,
      vehicle_id: true,
      season: true,
      tyre_count: true,
      rim_type: true,
      brand: true,
      model: true,
      dimension: true,
      dot_codes: true,
      tread_depth_mm_json: true,
      condition_notes: true,
      status: true,
      stored_since: true,
      last_change_on: true,
      planned_swap_on: true,
      swap_reminded_at: true,
      createdAt: true,
      events: {
        where: { tenant_id: tenantId },
        select: {
          event_type: true,
          occurred_at: true,
          odometer: true,
          tread_depth_mm_json: true,
          note: true,
          signed_by_name: true,
          signed_at: true,
          acknowledgement_text: true,
        },
        orderBy: { occurred_at: 'asc' },
      },
    },
    orderBy: { createdAt: 'asc' },
  });
}

/** Disposals the customer agreed to, also of a set that has another owner now; the staff member stays out. */
function fetchTyreSetDisposals({ prisma, tenantId, customerId }: Scope) {
  return prisma.tyreSetDisposal.findMany({
    where: { tenant_id: tenantId, consent_customer_id: customerId },
    select: {
      state: true,
      reason: true,
      consent_type: true,
      consent_date: true,
      consent_time: true,
      consent_person_name: true,
      earliest_disposal_on: true,
      disposed_at: true,
      closed_at: true,
      createdAt: true,
      confirmation_outbox_id: true,
      consent_document: { select: { filename: true, createdAt: true } },
      tyre_set: { select: { number: true, label: true } },
    },
    orderBy: { createdAt: 'asc' },
  });
}

/** Tyre sets taken over from or handed to another customer; who the other one is stays out. */
async function fetchTyreSetOwnerChanges({
  prisma,
  tenantId,
  customerId,
}: Scope) {
  const changes = await prisma.tyreSetEvent.findMany({
    where: {
      tenant_id: tenantId,
      OR: [{ from_customer_id: customerId }, { to_customer_id: customerId }],
    },
    select: {
      occurred_at: true,
      from_customer_id: true,
      tyre_set: { select: { number: true, label: true } },
    },
    orderBy: { occurred_at: 'asc' },
  });
  return changes.map(({ from_customer_id, ...change }) => ({
    ...change,
    customer_role:
      from_customer_id === customerId ? 'PREVIOUS_OWNER' : 'NEW_OWNER',
  }));
}

/** Cars bought from the customer, and cars bought from someone else that the customer owned before. */
async function fetchVehiclePurchases({
  prisma,
  tenantId,
  customerId,
  siteIds,
}: Scope) {
  const purchases = await prisma.vehiclePurchase.findMany({
    where: {
      tenant_id: tenantId,
      AND: [
        {
          OR: [
            { customer_id: customerId },
            { previous_owner_customer_id: customerId },
          ],
        },
        { OR: [{ site_id: { in: siteIds } }, { site_id: null }] },
      ],
    },
    select: {
      id: true,
      customer_id: true,
      previous_owner_customer_id: true,
      purchase_number: true,
      status: true,
      seller_type: true,
      make: true,
      model: true,
      year: true,
      vin: true,
      plate: true,
      previous_plate: true,
      color: true,
      mileage: true,
      registration_certificate_no: true,
      first_registration_date: true,
      purchase_price: true,
      received_at: true,
      createdAt: true,
    },
    orderBy: { createdAt: 'asc' },
  });
  // The plate from before the intake belongs to the previous owner, not to another seller.
  return purchases.map(
    ({
      customer_id: sellerId,
      purchase_price,
      previous_plate,
      previous_owner_customer_id: previousOwnerId,
      ...purchase
    }) => ({
      ...purchase,
      ...(previousOwnerId === customerId ? { previous_plate } : {}),
      ...(sellerId === customerId
        ? { customer_role: 'SELLER', purchase_price }
        : { customer_role: 'PREVIOUS_OWNER' }),
    }),
  );
}

/** Leasing sales the customer drives (AUT-4600): the company bought, so only the driving is theirs. */
async function fetchLeasingDrives({
  prisma,
  tenantId,
  customerId,
  siteIds,
}: Scope) {
  const rows = await prisma.vehicleSaleFinancing.findMany({
    where: {
      tenant_id: tenantId,
      driver_customer_id: customerId,
      vehicle_sale: {
        OR: [{ site_id: { in: siteIds } }, { site_id: null }],
      },
    },
    select: {
      contract_number: true,
      contract_ends_on: true,
      vehicle_sale: { select: { id: true, sale_number: true, status: true } },
    },
  });
  return rows.map(({ vehicle_sale, ...drive }) => ({
    ...vehicle_sale,
    ...drive,
    customer_role: 'DRIVER',
  }));
}

function fetchVehicleSales({ prisma, tenantId, customerId, siteIds }: Scope) {
  return prisma.vehicleSale.findMany({
    where: {
      tenant_id: tenantId,
      customer_id: customerId,
      OR: [{ site_id: { in: siteIds } }, { site_id: null }],
    },
    select: {
      id: true,
      sale_number: true,
      status: true,
      vehicle: {
        select: { id: true, make: true, model: true, vin: true, plate: true },
      },
      sale_price: true,
      reservation_deposit_snapshot: true,
      contract_concluded_at: true,
      handed_over_at: true,
      buyer_is_consumer: true,
      gewaehrleistung_shortened_negotiated: true,
      gewaehrleistung_note: true,
      gewaehrleistung_ends_on: true,
      presumption_ends_on: true,
      garantie_months: true,
      garantie_terms: true,
      trade_in_purchase_id: true,
      cancel_reason: true,
      cancelled_at: true,
      createdAt: true,
      follow_up_entries: { where: { tenant_id: tenantId }, ...FOLLOW_UPS },
    },
    orderBy: { createdAt: 'asc' },
  });
}

function fetchVehicleDeposits({ prisma, tenantId, customerId }: Scope) {
  return prisma.vehicleDeposit.findMany({
    where: { tenant_id: tenantId, customer_id: customerId },
    select: {
      id: true,
      vehicle_id: true,
      amount: true,
      method: true,
      received_on: true,
      receipt_number: true,
      paid_back_method: true,
      status: true,
      resolved_at: true,
    },
  });
}

function fetchCustomerAdvances({ prisma, tenantId, customerId }: Scope) {
  return prisma.customerAdvance.findMany({
    where: { tenant_id: tenantId, customer_id: customerId },
    select: {
      id: true,
      amount: true,
      remaining_amount: true,
      received_on: true,
      reference_text: true,
      paid_back_amount: true,
      paid_back_on: true,
      reversed_at: true,
    },
  });
}

/** AUT-3649: files added while the customer held the vehicle; also deleted ones, which are still stored. */
function fetchVehicleDocuments({ prisma, tenantId, customerId }: Scope) {
  return prisma.vehicleDocument.findMany({
    where: { tenant_id: tenantId, holder_customer_id: customerId },
    select: {
      vehicle_id: true,
      workshop_order_id: true,
      category: true,
      file_name: true,
      mime_type: true,
      size_bytes: true,
      createdAt: true,
      deleted_at: true,
    },
    orderBy: { createdAt: 'asc' },
  });
}

function fetchVehicleReservations({ prisma, tenantId, customerId }: Scope) {
  return prisma.vehicle.findMany({
    where: { tenant_id: tenantId, reserved_for_customer_id: customerId },
    select: {
      id: true,
      make: true,
      model: true,
      reserved_at: true,
      reserved_until: true,
      reservation_note: true,
      reservation_deposit: true,
    },
  });
}

function fetchEstimates({ prisma, tenantId, customerId }: Scope) {
  return prisma.workshopEstimate.findMany({
    where: { tenant_id: tenantId, workshop_order: { customer_id: customerId } },
    select: {
      id: true,
      estimate_number: true,
      workshop_order_id: true,
      requested_by_customer: true,
      createdAt: true,
      versions: {
        where: { tenant_id: tenantId },
        select: {
          version: true,
          status: true,
          sent_at: true,
          sent_channel: true,
          valid_until: true,
          total_net: true,
          total_tax: true,
          total_gross: true,
          approvals: {
            where: { tenant_id: tenantId },
            select: {
              channel: true,
              decision: true,
              decided_at: true,
              typed_full_name: true,
              recipient_email: true,
              ip_address: true,
              user_agent: true,
              accept_language: true,
              customer_reaction: true,
              decline_reason: true,
              decline_comment: true,
              note: true,
              revoked_at: true,
              revoke_reason: true,
              revoked_by_customer: true,
              distance_contract: {
                where: { tenant_id: tenantId },
                select: {
                  texts: true,
                  text_version: true,
                  shown_language: true,
                  early_start_requested: true,
                  concluded_at: true,
                  withdrawal_ends_at: true,
                  withdrawn_at: true,
                  withdrawal_ip_address: true,
                  withdrawal_user_agent: true,
                },
              },
            },
          },
          follow_up_entries: { where: { tenant_id: tenantId }, ...FOLLOW_UPS },
        },
        orderBy: { version: 'asc' },
      },
    },
    orderBy: { createdAt: 'asc' },
  });
}

function withoutPayer(snapshot: unknown): Record<string, unknown> {
  const content = { ...(snapshot as Record<string, unknown>) };
  delete content.payer;
  return content;
}

/**
 * AUT-4909: the repair orders of the customer's own workshop orders. A differing payer is another person, so the
 * payer block is left out (Art. 15(4)); a payer gets the order link only (`workshop_orders_billed_to`).
 */
async function fetchRepairOrders({
  prisma,
  tenantId,
  customerId,
  siteIds,
}: Scope) {
  const orders = await prisma.workshopOrder.findMany({
    where: {
      tenant_id: tenantId,
      customer_id: customerId,
      AND: [
        { OR: [{ site_id: { in: siteIds } }, { site_id: null }] },
        {
          OR: [
            { repair_orders: { some: { tenant_id: tenantId } } },
            { repair_order_waived_at: { not: null } },
          ],
        },
      ],
    },
    select: {
      order_number: true,
      repair_order_waiver_reason: true,
      repair_order_waived_at: true,
      repair_orders: {
        where: { tenant_id: tenantId },
        select: {
          status: true,
          channel: true,
          locale: true,
          price_mode: true,
          upper_limit_cents: true,
          terms_version: true,
          signed_by_name: true,
          signed_at: true,
          retain_until: true,
          created_at: true,
          scan_filename: true,
          snapshot_json: true,
        },
        orderBy: { created_at: 'asc' },
      },
    },
    orderBy: { createdAt: 'asc' },
  });
  return orders.map(({ repair_orders: documents, ...order }) => ({
    ...order,
    documents: documents.map(({ snapshot_json, ...document }) => ({
      ...document,
      content: withoutPayer(snapshot_json),
    })),
  }));
}

function fetchLoanerBookings({ prisma, tenantId, customerId }: Scope) {
  return prisma.loanerBooking.findMany({
    where: { tenant_id: tenantId, customer_id: customerId },
    select: {
      id: true,
      status: true,
      planned_from: true,
      planned_to: true,
      handed_over_at: true,
      returned_at: true,
      odometer_out: true,
      odometer_in: true,
      fuel_out: true,
      fuel_in: true,
      damage_notes_out: true,
      damage_notes_in: true,
      driver_licence_checked: true,
      abroad_allowed: true,
      abroad_countries: true,
      // Licence data of the customer only: other drivers are third parties.
      drivers: {
        where: { tenant_id: tenantId, is_customer: true },
        select: {
          licence_class: true,
          licence_valid_until: true,
          licence_no_expiry: true,
        },
      },
      notes: true,
      contacted_at: true,
      contact_note: true,
      agreed_daily_rate_cents: true,
      daily_rate_reason: true,
      createdAt: true,
      terms_snapshot: true,
      damage_claim_due_on: true,
      protocol_signatures: {
        where: { tenant_id: tenantId },
        select: { phase: true, signed_by_name: true, signed_at: true },
      },
      damages: {
        where: { tenant_id: tenantId },
        select: { phase: true, zone: true, note: true, createdAt: true },
      },
      driver_records: {
        where: { tenant_id: tenantId },
        select: {
          company_name: true,
          first_name: true,
          last_name: true,
          address_street: true,
          address_zip: true,
          address_city: true,
          address_country: true,
          plate: true,
          handed_over_at: true,
          returned_at: true,
          hold_reason: true,
        },
      },
    },
    orderBy: { planned_from: 'asc' },
  });
}

function fetchTestDrives({ prisma, tenantId, customerId }: Scope) {
  return prisma.vehicleTestDrive.findMany({
    where: { tenant_id: tenantId, customer_id: customerId },
    select: {
      id: true,
      starts_at: true,
      ends_at: true,
      plate: true,
      mileage_out: true,
      known_damages: true,
      driver_name: true,
      driver_company_name: true,
      driver_address: true,
      driver_phone: true,
      licence_checked: true,
    },
    orderBy: { starts_at: 'asc' },
  });
}

/** Orders of someone else that name this customer: the link only, not the other person's order texts. */
function fetchLinkedOrders(
  { prisma, tenantId, siteIds }: Scope,
  link: { bill_to_customer_id: string } | { approver_customer_id: string },
) {
  return prisma.workshopOrder.findMany({
    where: {
      tenant_id: tenantId,
      ...link,
      OR: [{ site_id: { in: siteIds } }, { site_id: null }],
    },
    select: { id: true, order_number: true, status: true, createdAt: true },
    orderBy: { createdAt: 'asc' },
  });
}

/** AUT-3337: sales orders of someone else that are invoiced to this customer: the link only. */
function fetchBilledSalesOrders({
  prisma,
  tenantId,
  customerId,
  siteIds,
}: Scope) {
  return prisma.salesOrder.findMany({
    where: {
      tenant_id: tenantId,
      bill_to_customer_id: customerId,
      OR: [{ site_id: { in: siteIds } }, { site_id: null }],
    },
    select: { id: true, order_number: true, status: true, createdAt: true },
    orderBy: { createdAt: 'asc' },
  });
}

/**
 * AUT-4530: handovers to the customer, and handovers of someone else that are invoiced to them: of those the link
 * only, not who picked the parts up or what came back and why (AUT-4534).
 */
async function fetchSalesDeliveries({
  prisma,
  tenantId,
  customerId,
  siteIds,
}: Scope) {
  const deliveries = await prisma.salesDelivery.findMany({
    where: {
      tenant_id: tenantId,
      site_id: { in: siteIds },
      OR: [{ customer_id: customerId }, { recipient_customer_id: customerId }],
    },
    select: {
      id: true,
      customer_id: true,
      sales_order_id: true,
      delivery_number: true,
      delivery_date: true,
      picked_up_by: true,
      lines: {
        select: {
          returns: {
            select: { return_date: true, quantity: true, reason: true },
            orderBy: { returned_at: 'asc' },
          },
        },
        orderBy: { position: 'asc' },
      },
    },
    orderBy: [{ delivery_date: 'asc' }, { delivery_number: 'asc' }],
  });
  return deliveries.map(
    ({ customer_id, picked_up_by, lines, ...delivery }) => ({
      ...delivery,
      ...(customer_id === customerId
        ? {
            customer_role: 'CUSTOMER',
            picked_up_by,
            returns: (lines ?? []).flatMap((line) => line.returns),
          }
        : { customer_role: 'INVOICE_RECIPIENT' }),
    }),
  );
}

async function fetchCustomerRecords({ prisma, tenantId, customerId }: Scope) {
  const where = { tenant_id: tenantId, customer_id: customerId };
  const [
    communicationStates,
    dunningBlocks,
    dunningNotices,
    mergedRecords,
    privacyReceipts,
    signatureRequests,
    eInvoiceRequirements,
    invoiceDeliveries,
  ] = await Promise.all([
    prisma.customerCommunicationState.findMany({
      where,
      select: {
        processing_status: true,
        preferred_service_channel: true,
        created_at: true,
        updated_at: true,
      },
    }),
    prisma.customerDunningBlock.findMany({
      where,
      select: {
        reason: true,
        block_until: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
    prisma.dunningNotice.findMany({
      where,
      select: {
        notice_number: true,
        level: true,
        notice_date: true,
        retain_until: true,
        sent_at: true,
        sent_channel: true,
        cancelled_at: true,
        cancel_reason: true,
        snapshot: true,
      },
      orderBy: { notice_number: 'asc' },
    }),
    prisma.customerMerge.findMany({
      where: { tenant_id: tenantId, target_customer_id: customerId },
      select: { source_customer_id: true, created_at: true },
    }),
    prisma.customerPrivacyNoticeReceipt.findMany({
      where,
      select: {
        id: true,
        language: true,
        notice_text_version: true,
        supplied_at: true,
        source: true,
        delivery_channel: true,
        paper_filename: true,
        created_at: true,
      },
      orderBy: { supplied_at: 'asc' },
    }),
    prisma.signatureRequest.findMany({
      where,
      select: {
        id: true,
        kind: true,
        status: true,
        channel: true,
        recipient_email: true,
        signee_name: true,
        signee_email: true,
        signing_location: true,
        signing_client_name: true,
        sent_at: true,
        signed_at: true,
        expired_at: true,
        cancelled_at: true,
        created_at: true,
      },
      orderBy: { created_at: 'asc' },
    }),
    prisma.eInvoiceRecipientRequirement.findMany({
      where,
      select: {
        customer_type: true,
        established_in_germany: true,
        required_profile: true,
        preferred_profile: true,
        electronic_address: true,
        electronic_address_scheme: true,
        buyer_reference: true,
        pdf_consent_at: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
    // AUT-3332: the address may have been typed for one send and exists nowhere else.
    prisma.invoiceDelivery.findMany({
      where: {
        tenant_id: tenantId,
        invoice: { tenant_id: tenantId, customer_id: customerId },
      },
      select: {
        invoice: { select: { invoice_number: true } },
        channel: true,
        state: true,
        recipient_email: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'asc' },
    }),
  ]);
  return {
    invoice_deliveries: invoiceDeliveries,
    e_invoice_requirements: eInvoiceRequirements,
    communication_states: communicationStates,
    dunning_blocks: dunningBlocks,
    dunning_notices: dunningNotices,
    merged_records: mergedRecords,
    privacy_notice_receipts: privacyReceipts,
    signature_requests: signatureRequests,
  };
}

async function fetchVehicleContactRecords({
  prisma,
  tenantId,
  customerId,
}: Scope) {
  const where = { tenant_id: tenantId, customer_id: customerId };
  const [contacts, hidden, registrationDocuments, calls] = await Promise.all([
    prisma.pickerlContactLog.findMany({
      where,
      select: {
        vehicle_id: true,
        due_month: true,
        contacted_at: true,
        channel: true,
        outcome: true,
        no_consent_reason: true,
        note: true,
        follow_up_on: true,
      },
      orderBy: { contacted_at: 'asc' },
    }),
    prisma.pickerlHiddenVehicle.findMany({
      where,
      select: {
        vehicle_id: true,
        due_month: true,
        reason: true,
        note: true,
        hidden_at: true,
      },
    }),
    prisma.registrationDocumentIntake.findMany({
      where: { tenant_id: tenantId, applied_customer_id: customerId },
      select: {
        id: true,
        state: true,
        document_kind: true,
        applied_vehicle_id: true,
        evidence: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.customerCollectionContact.findMany({
      where,
      select: {
        outcome: true,
        note: true,
        follow_up_on: true,
        created_at: true,
      },
      orderBy: { created_at: 'asc' },
    }),
  ]);
  return {
    collection_contacts: calls,
    pickerl_contacts: contacts,
    pickerl_hidden_vehicles: hidden,
    registration_documents: registrationDocuments,
  };
}

export async function fetchArt15LinkedRecords(
  scope: Scope,
  customer: RequesterCustomer & { email: string | null },
) {
  const [
    legacyDocuments,
    creditNotes,
    payments,
    invoiceWriteOffs,
    tyreSets,
    tyreSetOwnerChanges,
    tyreSetDisposals,
    vehiclePurchases,
    vehicleSales,
    leasingDrives,
    vehicleReservations,
    vehicleDeposits,
    customerAdvances,
    vehicleDocuments,
    vehicleOrders,
    estimates,
    loanerBookings,
    repairOrders,
    testDrives,
    ordersBilledTo,
    ordersApprovedBy,
    salesOrdersBilledTo,
    salesDeliveries,
    booking,
    customerRecords,
    vehicleContactRecords,
    importRecords,
  ] = await Promise.all([
    fetchLegacyDocuments(scope),
    fetchCreditNotes(scope),
    fetchPayments(scope),
    fetchInvoiceWriteOffs(scope),
    fetchTyreSets(scope),
    fetchTyreSetOwnerChanges(scope),
    fetchTyreSetDisposals(scope),
    fetchVehiclePurchases(scope),
    fetchVehicleSales(scope),
    fetchLeasingDrives(scope),
    fetchVehicleReservations(scope),
    fetchVehicleDeposits(scope),
    fetchCustomerAdvances(scope),
    fetchVehicleDocuments(scope),
    fetchArt15VehicleOrders(scope),
    fetchEstimates(scope),
    fetchLoanerBookings(scope),
    fetchRepairOrders(scope),
    fetchTestDrives(scope),
    fetchLinkedOrders(scope, { bill_to_customer_id: scope.customerId }),
    fetchLinkedOrders(scope, { approver_customer_id: scope.customerId }),
    fetchBilledSalesOrders(scope),
    fetchSalesDeliveries(scope),
    fetchBookingRequests(scope, customer),
    fetchCustomerRecords(scope),
    fetchVehicleContactRecords(scope),
    fetchImportRecords(scope),
  ]);
  const emailOnly = booking.sharedAddress ? null : customer.email;
  const emails = await fetchCustomerEmails(scope, emailOnly, {
    bookingRequestIds: booking.fullIds,
    tyreSetIds: tyreSets.map((set) => set.id),
    disposalMailIds: tyreSetDisposals.flatMap(
      (disposal) => disposal.confirmation_outbox_id ?? [],
    ),
  });
  const sections = {
    legacy_documents: legacyDocuments,
    credit_notes: creditNotes,
    payments,
    invoice_write_offs: invoiceWriteOffs,
    tyre_sets: tyreSets,
    tyre_set_owner_changes: tyreSetOwnerChanges,
    // The mail itself is in `emails`; its queue id is internal.
    tyre_set_disposals: tyreSetDisposals.map((disposal) => ({
      ...disposal,
      confirmation_outbox_id: undefined,
    })),
    vehicle_purchases: vehiclePurchases,
    vehicle_sales: [...vehicleSales, ...leasingDrives],
    vehicle_reservations: vehicleReservations,
    vehicle_deposits: vehicleDeposits,
    customer_advances: customerAdvances,
    vehicle_orders: vehicleOrders,
    vehicle_documents: vehicleDocuments,
    estimates,
    loaner_bookings: loanerBookings,
    repair_orders: repairOrders,
    test_drives: testDrives,
    workshop_orders_billed_to: ordersBilledTo,
    workshop_orders_approved_by: ordersApprovedBy,
    sales_orders_billed_to: salesOrdersBilledTo,
    sales_deliveries: salesDeliveries,
    booking_requests: booking.exported,
    emails,
    ...importRecords,
    ...customerRecords,
    ...vehicleContactRecords,
  };
  return { sections, withheldPhones: booking.withheldPhones };
}
