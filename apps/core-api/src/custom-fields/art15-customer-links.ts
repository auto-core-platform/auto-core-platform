/**
 * Every field in prisma/schema.prisma that links a row to a customer, as `Model.field` (AUT-4414).
 * A link is exported in the named Art. 15 section, or left out for the stated reason.
 * `art15-customer-links.spec.ts` fails when the schema has a link that is not listed here.
 */
export type Art15CustomerLink = { section: string } | { leftOut: string };

export const ART15_CUSTOMER_LINKS: Record<string, Art15CustomerLink> = {
  'Customer.default_bill_to_customer_id': { section: 'customer' },
  'CustomerCommunicationState.customer_id': { section: 'communication_states' },
  'CustomerConsent.customer_id': { section: 'consent_events' },
  'CustomerConsentUnsubscribeToken.customer_id': {
    leftOut:
      'Security token hashes for unsubscribe links; a used link is visible in consent_events.',
  },
  'CustomerContactPoint.customer_id': { section: 'contact_points' },
  'CustomerDunningBlock.customer_id': { section: 'dunning_blocks' },
  'CustomerMerge.source_customer_id': { section: 'merged_records' },
  'CustomerMerge.target_customer_id': { section: 'merged_records' },
  'CustomerNote.customer_id': { section: 'customer_notes' },
  'CustomerPrivacyNoticeReceipt.customer_id': {
    section: 'privacy_notice_receipts',
  },
  'CostBearerPayer.payer_customer_id': {
    leftOut:
      'Billing setup of the tenant (which company pays warranty or insurance work), not data about a person beyond the master data.',
  },
  'Invoice.customer_id': { section: 'invoices' },
  'LegacyDocument.customer_id': { section: 'legacy_documents' },
  'LegacyDocument.bill_to_customer_id': { section: 'legacy_documents' },
  'LoanerBooking.customer_id': { section: 'loaner_bookings' },
  'PickerlContactLog.customer_id': { section: 'pickerl_contacts' },
  'PickerlHiddenVehicle.customer_id': { section: 'pickerl_hidden_vehicles' },
  'RegistrationDocumentIntake.applied_customer_id': {
    section: 'registration_documents',
  },
  'SalesOrder.customer_id': { section: 'sales_orders' },
  'SignatureRequest.customer_id': { section: 'signature_requests' },
  'TyreSet.customer_id': { section: 'tyre_sets' },
  'Vehicle.customer_id': { section: 'vehicles' },
  'Vehicle.reserved_for_customer_id': { section: 'vehicle_reservations' },
  'VehicleParty.customer_id': { section: 'vehicle_roles' },
  'VehiclePurchase.customer_id': { section: 'vehicle_purchases' },
  'VehiclePurchase.previous_owner_customer_id': {
    section: 'vehicle_purchases',
  },
  'VehicleSale.customer_id': { section: 'vehicle_sales' },
  'WorkshopBookingRequest.customer_name': { section: 'booking_requests' },
  'WorkshopOrder.customer_id': { section: 'workshop_orders' },
  'WorkshopOrder.bill_to_customer_id': {
    section: 'workshop_orders_billed_to',
  },
};
