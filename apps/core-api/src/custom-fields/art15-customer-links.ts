/**
 * Every field in prisma/schema.prisma that can link a row to a customer, as `Model.field` (AUT-4414): a relation
 * to Customer, a `…customer_id` / `…customer_name` column, or an `entity_id` / `source_entity_id` /
 * `resource_id` that names its target by type. A link is exported in the named Art. 15 section, or left out for
 * the stated reason. `art15-customer-links.spec.ts` fails when the schema has a link that is not listed here.
 *
 * Records that hang on an order or invoice rather than on the customer are not links and are not exported:
 * invoice and sales order lines, the dunning state of an invoice and the signed vehicle check-in. The repair order
 * (AUT-4909) hangs on the order too, but is exported in `repair_orders`.
 */
export type Art15CustomerLink = { section: string } | { leftOut: string };

export const ART15_CUSTOMER_LINKS: Record<string, Art15CustomerLink> = {
  'AgentActionLog.entity_id': {
    leftOut:
      'Internal log of what an AI agent did; changes to the customer record are in change_history.',
  },
  'AuditLog.entity_id': { section: 'change_history' },
  'Customer.default_bill_to_customer_id': { section: 'customer' },
  'CustomerCommunicationState.customer_id': { section: 'communication_states' },
  'CustomerConsent.customer_id': { section: 'consent_events' },
  'CustomerConsentUnsubscribeToken.customer_id': {
    leftOut:
      'Security token hashes for unsubscribe links; a used link is visible in consent_events.',
  },
  'CustomerContactPoint.customer_id': { section: 'contact_points' },
  'CustomerDunningBlock.customer_id': { section: 'dunning_blocks' },
  'DunningNotice.customer_id': { section: 'dunning_notices' },
  'CustomerMerge.source_customer_id': { section: 'merged_records' },
  'CustomerMerge.target_customer_id': { section: 'merged_records' },
  'CustomerNote.customer_id': { section: 'customer_notes' },
  'CustomerPrivacyNoticeReceipt.customer_id': {
    section: 'privacy_notice_receipts',
  },
  'CashMovementLine.old_document_customer_name': {
    leftOut:
      'Name copied from an old-system document, with no link to a customer record; no cash movement can be written yet (AUT-4490).',
  },
  'CostBearerPayer.payer_customer_id': {
    leftOut:
      'Billing setup of the tenant (which company pays warranty or insurance work), not data about a person beyond the master data.',
  },
  'DomainEvent.entity_id': {
    leftOut:
      'Integration feed that repeats changes to records exported in their own sections.',
  },
  'EInvoiceRecipientRequirement.customer_id': {
    section: 'e_invoice_requirements',
  },
  'ExternalIdMapping.entity_id': { section: 'external_ids' },
  'HttpIdempotencyKey.resource_id': {
    leftOut:
      'Short-lived keys against duplicate requests; they hold no data about the person.',
  },
  // Without `errors_json` / `warnings_json`: import checks, whose texts can name other customers.
  'ImportJobRow.entity_id': { section: 'import_rows' },
  'NotificationOutbox.source_entity_id': { section: 'emails' },
  'Invoice.customer_id': { section: 'invoices' },
  'LegacyDocument.customer_id': { section: 'legacy_documents' },
  'LegacyDocument.bill_to_customer_id': { section: 'legacy_documents' },
  'CustomerAdvance.customer_id': { section: 'customer_advances' },
  'LoanerBooking.customer_id': { section: 'loaner_bookings' },
  'CustomerCollectionContact.customer_id': { section: 'collection_contacts' },
  'PickerlContactLog.customer_id': { section: 'pickerl_contacts' },
  'PickerlHiddenVehicle.customer_id': { section: 'pickerl_hidden_vehicles' },
  'StaffTask.customer_id': { section: 'tasks' },
  'RegistrationDocumentIntake.applied_customer_id': {
    section: 'registration_documents',
  },
  'SalesDelivery.customer_id': { section: 'sales_deliveries' },
  'SalesDelivery.recipient_customer_id': { section: 'sales_deliveries' },
  'SalesOrder.customer_id': { section: 'sales_orders' },
  'SalesOrder.bill_to_customer_id': { section: 'sales_orders_billed_to' },
  'SignatureRequest.customer_id': { section: 'signature_requests' },
  'SupervisionTriageAck.entity_id': {
    leftOut:
      'Which staff member has seen a to-do item; no data about the customer.',
  },
  'TyreSet.customer_id': { section: 'tyre_sets' },
  'TyreSetDisposal.consent_customer_id': { section: 'tyre_set_disposals' },
  'TyreSetEvent.from_customer_id': { section: 'tyre_set_owner_changes' },
  'TyreSetEvent.to_customer_id': { section: 'tyre_set_owner_changes' },
  'Vehicle.customer_id': { section: 'vehicles' },
  'Vehicle.reserved_for_customer_id': { section: 'vehicle_reservations' },
  'VehicleDeposit.customer_id': { section: 'vehicle_deposits' },
  'VehicleDocument.holder_customer_id': { section: 'vehicle_documents' },
  'VehicleOrder.customer_id': { section: 'vehicle_orders' },
  'VehicleOrderCustomerChange.customer_id': { section: 'vehicle_orders' },
  'VehicleOrderDocument.customer_id': { section: 'vehicle_orders' },
  'VehicleParty.customer_id': { section: 'vehicle_roles' },
  'VehiclePurchase.customer_id': { section: 'vehicle_purchases' },
  'VehiclePurchase.previous_owner_customer_id': {
    section: 'vehicle_purchases',
  },
  'VehicleSale.customer_id': { section: 'vehicle_sales' },
  'VehicleSaleFinancing.driver_customer_id': { section: 'vehicle_sales' },
  'VehicleTestDrive.customer_id': { section: 'test_drives' },
  'WorkshopBookingRequest.customer_name': { section: 'booking_requests' },
  'WorkshopDistanceContract.concluding_customer_id': {
    leftOut:
      'Who concluded a remote order; its texts and times are exported with the estimates of the order, and the link adds no data about the person.',
  },
  'WorkshopOrder.customer_id': { section: 'workshop_orders' },
  'WorkshopTask.payer_customer_id': {
    leftOut:
      'Which company pays warranty or goodwill work on a task; billing setup, not data about the person beyond the master data.',
  },
  'WorkshopOrder.bill_to_customer_id': {
    section: 'workshop_orders_billed_to',
  },
  'WorkshopOrder.approver_customer_id': {
    section: 'workshop_orders_approved_by',
  },
};
