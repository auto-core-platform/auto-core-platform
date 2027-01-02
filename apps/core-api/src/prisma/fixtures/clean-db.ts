import { enableLegacyMigrationPurgeFlag } from './legacy-migration-purge-flag.js';
import type { SeedPrismaClient } from './types.js';
import {
  DEMO_GEWAHRLEISTUNG_PURCHASE_NUMBERS,
  DEMO_GEWAHRLEISTUNG_CUSTOMER_EMAILS,
  DEMO_GEWAHRLEISTUNG_SALE_NUMBERS,
  DEMO_GEWAHRLEISTUNG_VINS,
} from './gewaehrleistung-demo.constants.js';

export interface TableCleaner {
  table: string;
  clean: (prisma: SeedPrismaClient) => Promise<unknown>;
}

/**
 * Ordered list of table cleaners arranged in topological order to satisfy foreign key constraints.
 * Dependent / child tables are cleaned before referenced / parent tables.
 * `tenants` is cleaned last because all tenant-scoped tables reference it via foreign key.
 * Every table that references `tenants`, directly or through another table, needs a cleaner here.
 * clean-db.spec.ts checks this against prisma/schema.prisma.
 */
export const TABLE_CLEANERS: TableCleaner[] = [
  {
    table: 'webhook_deliveries',
    clean: (p) => p.webhookDelivery.deleteMany(),
  },
  {
    table: 'inventory_count_entries',
    clean: (p) => p.inventoryCountEntry.deleteMany(),
  },
  {
    table: 'inventory_count_lines',
    clean: (p) => p.inventoryCountLine.deleteMany(),
  },
  {
    table: 'inventory_count_item_values',
    clean: (p) => p.inventoryCountItemValue.deleteMany(),
  },
  { table: 'inventory_counts', clean: (p) => p.inventoryCount.deleteMany() },
  {
    table: 'inventory_count_sequences',
    clean: (p) => p.inventoryCountSequence.deleteMany(),
  },
  {
    table: 'dunning_levels',
    clean: (p) => p.dunningLevel.deleteMany(),
  },
  {
    table: 'catalog_item_stock_levels',
    clean: (p) => p.catalogItemStockLevel.deleteMany(),
  },
  {
    table: 'catalog_item_site_history',
    clean: (p) => p.catalogItemSiteHistory.deleteMany(),
  },
  {
    table: 'catalog_item_monthly_history',
    clean: (p) => p.catalogItemMonthlyHistory.deleteMany(),
  },
  {
    table: 'catalog_item_default_locations',
    clean: (p) => p.catalogItemDefaultLocation.deleteMany(),
  },
  {
    table: 'webhook_endpoints',
    clean: (p) => p.webhookEndpoint.deleteMany(),
  },
  { table: 'scanner_writes', clean: (p) => p.scannerWrite.deleteMany() },
  {
    table: 'scanner_receipt_reversals',
    clean: (p) => p.scannerReceiptReversal.deleteMany(),
  },
  { table: 'putaway_lines', clean: (p) => p.putawayLine.deleteMany() },
  { table: 'scanner_receipts', clean: (p) => p.scannerReceipt.deleteMany() },
  {
    table: 'scanner_request_logs',
    clean: (p) => p.scannerRequestLog.deleteMany(),
  },
  {
    table: 'scanner_storage_mappings',
    clean: (p) => p.scannerStorageMapping.deleteMany(),
  },
  {
    table: 'scanner_user_links',
    clean: (p) => p.scannerUserLink.deleteMany(),
  },
  {
    table: 'scanner_installations',
    clean: (p) => p.scannerInstallation.deleteMany(),
  },
  {
    table: 'scanner_integrations',
    clean: (p) => p.scannerIntegration.deleteMany(),
  },
  {
    table: 'tyre_wheel_readings',
    clean: (p) => p.tyreWheelReading.deleteMany(),
  },
  { table: 'tyre_measurements', clean: (p) => p.tyreMeasurement.deleteMany() },
  {
    table: 'tyre_storage_media',
    clean: (p) => p.tyreStorageMedia.deleteMany(),
  },
  // AUT-4537: they point at delivery lines, invoices and their lines, and credit notes.
  {
    table: 'invoice_delivery_lines',
    clean: (p) => p.invoiceDeliveryLine.deleteMany(),
  },
  // AUT-4530: they point at stock bookings, order lines and customers.
  {
    table: 'sales_delivery_stock_bookings',
    clean: (p) => p.salesDeliveryStockBooking.deleteMany(),
  },
  {
    table: 'sales_delivery_returns',
    clean: (p) => p.salesDeliveryReturn.deleteMany(),
  },
  {
    table: 'sales_delivery_lines',
    clean: (p) => p.salesDeliveryLine.deleteMany(),
  },
  { table: 'sales_deliveries', clean: (p) => p.salesDelivery.deleteMany() },
  {
    table: 'inventory_transactions',
    clean: async (p) => {
      await p.inventoryTransaction.deleteMany({
        where: { reversal_of_transaction_id: { not: null } },
      });
      await p.inventoryTransaction.deleteMany();
    },
  },
  {
    table: 'parts_reservations',
    clean: (p) => p.partsReservation.deleteMany(),
  },
  {
    table: 'parts_requisition_lines',
    clean: (p) => p.partsRequisitionLine.deleteMany(),
  },
  {
    table: 'parts_requisitions',
    clean: (p) => p.partsRequisition.deleteMany(),
  },
  {
    table: 'vehicle_nova_entries',
    clean: (p) => p.vehicleNovaEntry.deleteMany(),
  },
  {
    table: 'vehicle_purchase_payments',
    clean: (p) => p.vehiclePurchasePayment.deleteMany(),
  },
  {
    table: 'vehicle_purchase_bills',
    clean: (p) => p.vehiclePurchaseBill.deleteMany(),
  },
  {
    table: 'purchase_invoice_payments',
    clean: (p) => p.purchaseInvoicePayment.deleteMany(),
  },
  {
    table: 'supplier_return_credits',
    clean: (p) => p.supplierReturnCredit.deleteMany(),
  },
  {
    table: 'supplier_return_lines',
    clean: (p) => p.supplierReturnLine.deleteMany(),
  },
  {
    table: 'supplier_returns',
    clean: (p) => p.supplierReturn.deleteMany(),
  },
  {
    table: 'supplier_return_rules',
    clean: (p) => p.supplierReturnRule.deleteMany(),
  },
  {
    table: 'supplier_return_sequences',
    clean: (p) => p.supplierReturnSequence.deleteMany(),
  },
  {
    table: 'vendor_credit_notes',
    clean: (p) => p.vendorCreditNote.deleteMany(),
  },
  {
    table: 'purchase_invoice_lines',
    clean: (p) => p.purchaseInvoiceLine.deleteMany(),
  },
  {
    table: 'inventory_revaluations',
    clean: async (p) => {
      // Reversal rows point at the booking they undo.
      await p.inventoryRevaluation.deleteMany({
        where: { reverses_id: { not: null } },
      });
      return p.inventoryRevaluation.deleteMany();
    },
  },
  {
    table: 'vehicle_ledger_entries',
    clean: async (p) => {
      const vehicles = await p.vehicle.findMany({
        where: {
          tenant: { is: { slug: 'default-workshop' } },
          vin: { in: [...DEMO_GEWAHRLEISTUNG_VINS] },
        },
        select: { id: true },
      });
      await p.vehicleLedgerEntry.deleteMany({
        where: { vehicle_id: { in: vehicles.map(({ id }) => id) } },
      });
      await p.vehicleLedgerEntry.deleteMany();
    },
  },
  { table: 'purchase_invoices', clean: (p) => p.purchaseInvoice.deleteMany() },
  {
    table: 'purchase_receipt_lines',
    clean: (p) => p.purchaseReceiptLine.deleteMany(),
  },
  {
    table: 'purchase_invoice_sequences',
    clean: (p) => p.purchaseInvoiceSequence.deleteMany(),
  },
  {
    table: 'purchase_order_replacement_lines',
    clean: (p) => p.purchaseOrderReplacementLine.deleteMany(),
  },
  {
    table: 'purchase_order_replacements',
    clean: (p) => p.purchaseOrderReplacement.deleteMany(),
  },
  {
    table: 'purchase_order_items',
    clean: (p) => p.purchaseOrderItem.deleteMany(),
  },
  { table: 'purchase_receipts', clean: (p) => p.purchaseReceipt.deleteMany() },
  {
    table: 'purchase_order_files',
    clean: (p) => p.purchaseOrderFile.deleteMany(),
  },
  {
    table: 'purchase_order_uploads',
    clean: (p) => p.purchaseOrderUpload.deleteMany(),
  },
  {
    table: 'part_cancellations',
    clean: (p) => p.partCancellation.deleteMany(),
  },
  { table: 'purchase_orders', clean: (p) => p.purchaseOrder.deleteMany() },
  {
    table: 'purchase_order_sequences',
    clean: (p) => p.purchaseOrderSequence.deleteMany(),
  },
  { table: 'inventory_stocks', clean: (p) => p.inventoryStock.deleteMany() },
  {
    table: 'inventory_valuations',
    clean: (p) => p.inventoryValuation.deleteMany(),
  },
  {
    table: 'cash_receipt_events',
    clean: (p) => p.cashReceiptEvent.deleteMany(),
  },
  {
    table: 'cash_safe_entries',
    clean: (p) => p.cashSafeEntry.deleteMany(),
  },
  {
    table: 'cash_movement_lines',
    clean: (p) => p.cashMovementLine.deleteMany(),
  },
  {
    table: 'cash_movement_tenders',
    clean: (p) => p.cashMovementTender.deleteMany(),
  },
  {
    table: 'credit_note_requests',
    clean: (p) => p.creditNoteRequest.deleteMany(),
  },
  {
    table: 'supplier_e_invoice_validations',
    clean: (p) => p.supplierEInvoiceValidation.deleteMany(),
  },
  {
    table: 'supplier_e_invoice_receipts',
    clean: async (p) => {
      // A receipt can point at an earlier one.
      await p.supplierEInvoiceReceipt.updateMany({
        data: { conflicting_receipt_id: null },
      });
      await p.supplierEInvoiceReceipt.deleteMany();
    },
  },
  {
    table: 'e_invoice_dispatches',
    clean: (p) => p.eInvoiceDispatch.deleteMany(),
  },
  {
    table: 'e_invoice_artifacts',
    clean: (p) => p.eInvoiceArtifact.deleteMany(),
  },
  {
    table: 'e_invoice_validations',
    clean: (p) => p.eInvoiceValidation.deleteMany(),
  },
  {
    table: 'e_invoice_stages',
    clean: (p) => p.eInvoiceStage.deleteMany(),
  },
  {
    table: 'e_invoice_documents',
    clean: (p) => p.eInvoiceDocument.deleteMany(),
  },
  { table: 'credit_note_items', clean: (p) => p.creditNoteItem.deleteMany() },
  {
    table: 'invoice_deliveries',
    clean: (p) => p.invoiceDelivery.deleteMany(),
  },
  {
    table: 'invoice_down_payments',
    clean: (p) => p.invoiceDownPayment.deleteMany(),
  },
  { table: 'invoice_items', clean: (p) => p.invoiceItem.deleteMany() },
  { table: 'credit_notes', clean: (p) => p.creditNote.deleteMany() },
  {
    table: 'invoice_brand_asset_references',
    clean: (p) => p.invoiceBrandAssetReference.deleteMany(),
  },
  {
    table: 'sales_order_item_reservations',
    clean: (p) => p.salesOrderItemReservation.deleteMany(),
  },
  {
    table: 'sales_order_item_picks',
    clean: (p) => p.salesOrderItemPick.deleteMany(),
  },
  { table: 'sales_order_items', clean: (p) => p.salesOrderItem.deleteMany() },
  {
    table: 'stock_transfer_lines',
    clean: (p) => p.stockTransferLine.deleteMany(),
  },
  {
    table: 'domain_event_consumer_deliveries',
    clean: (p) => p.domainEventConsumerDelivery.deleteMany(),
  },
  {
    table: 'inspection_measurements',
    clean: (p) => p.inspectionMeasurement.deleteMany(),
  },
  {
    table: 'inspection_measurement_imports',
    clean: (p) => p.inspectionMeasurementImport.deleteMany(),
  },
  {
    table: 'inspection_measurement_identities',
    clean: (p) => p.inspectionMeasurementIdentity.deleteMany(),
  },
  {
    table: 'vehicle_valuation_snapshots',
    clean: (p) => p.vehicleValuationSnapshot.deleteMany(),
  },
  {
    table: 'customer_communication_states',
    clean: (p) => p.customerCommunicationState.deleteMany(),
  },
  {
    table: 'customer_consent_unsubscribe_tokens',
    clean: (p) => p.customerConsentUnsubscribeToken.deleteMany(),
  },
  { table: 'customer_consents', clean: (p) => p.customerConsent.deleteMany() },
  {
    table: 'customer_contact_points',
    clean: (p) => p.customerContactPoint.deleteMany(),
  },
  {
    table: 'loaner_booking_drivers',
    clean: (p) => p.loanerBookingDriver.deleteMany(),
  },
  {
    table: 'loaner_driver_records',
    clean: (p) => p.loanerDriverRecord.deleteMany(),
  },
  {
    table: 'loaner_vehicle_damages',
    clean: (p) => p.loanerVehicleDamage.deleteMany(),
  },
  { table: 'loaner_charges', clean: (p) => p.loanerCharge.deleteMany() },
  {
    table: 'loaner_charge_settings',
    clean: (p) => p.loanerChargeSettings.deleteMany(),
  },
  {
    table: 'loaner_protocol_signatures',
    clean: (p) => p.loanerProtocolSignature.deleteMany(),
  },
  {
    table: 'loaner_terms_versions',
    clean: (p) => p.loanerTermsVersion.deleteMany(),
  },
  {
    table: 'repair_order_terms_versions',
    clean: (p) => p.repairOrderTermsVersion.deleteMany(),
  },
  { table: 'loaner_bookings', clean: (p) => p.loanerBooking.deleteMany() },
  { table: 'loaner_vehicles', clean: (p) => p.loanerVehicle.deleteMany() },
  { table: 'agent_action_logs', clean: (p) => p.agentActionLog.deleteMany() },
  // Platform rules (tenant_id NULL) come from migrations; the seed does not recreate them.
  {
    table: 'agent_policy_rules',
    clean: (p) =>
      p.agentPolicyRule.deleteMany({ where: { tenant_id: { not: null } } }),
  },
  { table: 'agent_proposals', clean: (p) => p.agentProposal.deleteMany() },
  {
    table: 'attendance_correction_requests',
    clean: (p) => p.attendanceCorrectionRequest.deleteMany(),
  },
  { table: 'attendance_events', clean: (p) => p.attendanceEvent.deleteMany() },
  {
    table: 'audit_integrity_checks',
    clean: (p) => p.auditIntegrityCheck.deleteMany(),
  },
  { table: 'audit_logs', clean: (p) => p.auditLog.deleteMany() },
  {
    table: 'credit_note_sequences',
    clean: (p) => p.creditNoteSequence.deleteMany(),
  },
  {
    table: 'sales_delivery_sequences',
    clean: (p) => p.salesDeliverySequence.deleteMany(),
  },
  {
    table: 'decision_shadow_logs',
    clean: (p) => p.decisionShadowLog.deleteMany(),
  },
  {
    table: 'document_brand_profiles',
    clean: (p) => p.documentBrandProfile.deleteMany(),
  },
  {
    table: 'document_brand_extractions',
    clean: (p) => p.documentBrandExtraction.deleteMany(),
  },
  {
    table: 'document_brand_quota_events',
    clean: (p) => p.documentBrandQuotaEvent.deleteMany(),
  },
  {
    table: 'document_brand_quota_locks',
    clean: (p) => p.documentBrandQuotaLock.deleteMany(),
  },
  {
    table: 'domain_event_consumer_progress',
    clean: (p) => p.domainEventConsumerProgress.deleteMany(),
  },
  {
    table: 'employee_leave_carryovers',
    clean: (p) => p.employeeLeaveCarryover.deleteMany(),
  },
  {
    table: 'employee_leave_forfeitures',
    clean: (p) => p.employeeLeaveForfeiture.deleteMany(),
  },
  {
    table: 'employee_leave_reminders',
    clean: (p) => p.employeeLeaveReminder.deleteMany(),
  },
  {
    table: 'employee_leave_balances',
    clean: (p) => p.employeeLeaveBalance.deleteMany(),
  },
  {
    table: 'employee_work_schedule_days',
    clean: (p) => p.employeeWorkScheduleDay.deleteMany(),
  },
  {
    table: 'employee_productivity',
    clean: (p) => p.employeeProductivity.deleteMany(),
  },
  {
    table: 'employee_work_schedules',
    clean: (p) => p.employeeWorkSchedule.deleteMany(),
  },
  {
    table: 'external_id_mappings',
    clean: (p) => p.externalIdMapping.deleteMany(),
  },
  { table: 'vehicle_deposits', clean: (p) => p.vehicleDeposit.deleteMany() },
  { table: 'fiscal_receipts', clean: (p) => p.fiscalReceipt.deleteMany() },
  {
    table: 'invoice_write_offs',
    clean: (p) => p.invoiceWriteOff.deleteMany(),
  },
  { table: 'payments', clean: (p) => p.payment.deleteMany() },
  {
    table: 'customer_advances',
    clean: (p) => p.customerAdvance.deleteMany(),
  },
  {
    table: 'bank_ignore_rules',
    clean: (p) => p.bankIgnoreRule.deleteMany(),
  },
  {
    table: 'cash_movements',
    clean: async (p) => {
      // A correction restricts deleting its original.
      await p.cashMovement.deleteMany({
        where: { corrects_movement_id: { not: null } },
      });
      await p.cashMovement.deleteMany();
    },
  },
  { table: 'cash_closings', clean: (p) => p.cashClosing.deleteMany() },
  { table: 'register_outages', clean: (p) => p.registerOutage.deleteMany() },
  { table: 'cash_limits', clean: (p) => p.cashLimits.deleteMany() },
  { table: 'cash_approvals', clean: (p) => p.cashApproval.deleteMany() },
  {
    table: 'cash_register_users',
    clean: (p) => p.cashRegisterUser.deleteMany(),
  },
  { table: 'register_exports', clean: (p) => p.registerExport.deleteMany() },
  { table: 'register_receipts', clean: (p) => p.registerReceipt.deleteMany() },
  {
    table: 'fiscal_provider_accounts',
    clean: (p) => p.fiscalProviderAccount.deleteMany(),
  },
  { table: 'cash_registers', clean: (p) => p.cashRegister.deleteMany() },
  {
    table: 'german_register_archives',
    clean: (p) => p.germanRegisterArchive.deleteMany(),
  },
  { table: 'german_tse_units', clean: (p) => p.germanTseUnit.deleteMany() },
  {
    table: 'bank_legacy_filings',
    clean: (p) => p.bankLegacyFiling.deleteMany(),
  },
  {
    table: 'bank_export_batches',
    clean: (p) => p.bankExportBatch.deleteMany(),
  },
  {
    table: 'bank_transactions',
    clean: (p) => p.bankTransaction.deleteMany(),
  },
  {
    table: 'bank_statement_imports',
    clean: (p) => p.bankStatementImport.deleteMany(),
  },
  {
    table: 'dunning_notice_positions',
    clean: (p) => p.dunningNoticePosition.deleteMany(),
  },
  { table: 'dunning_notices', clean: (p) => p.dunningNotice.deleteMany() },
  { table: 'dunning_approvals', clean: (p) => p.dunningApproval.deleteMany() },
  {
    table: 'dunning_notice_sequences',
    clean: (p) => p.dunningNoticeSequence.deleteMany(),
  },
  {
    table: 'invoice_dunning_states',
    clean: (p) => p.invoiceDunningState.deleteMany(),
  },
  {
    table: 'invoice_e_invoice_overrides',
    clean: (p) => p.invoiceEInvoiceOverride.deleteMany(),
  },
  {
    table: 'invoices',
    clean: async (p) => {
      await p.invoice.deleteMany({
        where: {
          tenant: { is: { slug: 'default-workshop' } },
          vehicle_sale: {
            is: { sale_number: { in: [...DEMO_GEWAHRLEISTUNG_SALE_NUMBERS] } },
          },
        },
      });
      await p.invoice.deleteMany();
    },
  },
  {
    table: 'vendor_bank_confirmations',
    clean: (p) => p.vendorBankConfirmation.deleteMany(),
  },
  { table: 'vendor_articles', clean: (p) => p.vendorArticle.deleteMany() },
  {
    table: 'catalog_price_histories',
    clean: (p) => p.catalogPriceHistory.deleteMany(),
  },
  { table: 'sales_orders', clean: (p) => p.salesOrder.deleteMany() },
  { table: 'fiscal_registers', clean: (p) => p.fiscalRegister.deleteMany() },
  {
    table: 'legacy_document_lines',
    clean: (p) => p.legacyDocumentLine.deleteMany(),
  },
  { table: 'legacy_documents', clean: (p) => p.legacyDocument.deleteMany() },
  { table: 'import_job_rows', clean: (p) => p.importJobRow.deleteMany() },
  { table: 'import_jobs', clean: (p) => p.importJob.deleteMany() },
  { table: 'migration_runs', clean: (p) => p.migrationRun.deleteMany() },
  {
    table: 'import_mapping_profiles',
    clean: (p) => p.importMappingProfile.deleteMany(),
  },
  { table: 'import_sources', clean: (p) => p.importSource.deleteMany() },
  {
    table: 'inspection_catalogue_entries',
    clean: (p) => p.inspectionCatalogueEntry.deleteMany(),
  },
  {
    table: 'inspection_catalogue_imports',
    clean: (p) => p.inspectionCatalogueImport.deleteMany(),
  },
  {
    table: 'inspection_device_evidence',
    clean: (p) => p.inspectionDeviceEvidence.deleteMany(),
  },
  {
    table: 'inspection_device_sources',
    clean: (p) => p.inspectionDeviceSource.deleteMany(),
  },
  {
    table: 'inspection_exchange_events',
    clean: (p) => p.inspectionExchangeEvent.deleteMany(),
  },
  {
    table: 'inspection_finding_references',
    clean: (p) => p.inspectionFindingReference.deleteMany(),
  },
  {
    table: 'inspection_support_events',
    clean: (p) => p.inspectionSupportEvent.deleteMany(),
  },
  {
    table: 'inspector_evidence_revisions',
    clean: (p) => p.inspectorEvidenceRevision.deleteMany(),
  },
  { table: 'invoice_sequences', clean: (p) => p.invoiceSequence.deleteMany() },
  { table: 'labor_entries', clean: (p) => p.laborEntry.deleteMany() },
  {
    table: 'supervision_triage_acks',
    clean: (p) => p.supervisionTriageAck.deleteMany(),
  },
  { table: 'leave_notices', clean: (p) => p.leaveNotice.deleteMany() },
  { table: 'leave_requests', clean: (p) => p.leaveRequest.deleteMany() },
  {
    table: 'mcp_write_command_receipts',
    clean: (p) => p.mcpWriteCommandReceipt.deleteMany(),
  },
  {
    table: 'registration_intake_byte_purges',
    clean: (p) => p.registrationIntakeBytePurge.deleteMany(),
  },
  {
    table: 'registration_document_intakes',
    clean: (p) => p.registrationDocumentIntake.deleteMany(),
  },
  {
    table: 'stock_transfer_reservations',
    clean: (p) => p.stockTransferReservation.deleteMany(),
  },
  {
    table: 'stock_transfer_commands',
    clean: (p) => p.stockTransferCommand.deleteMany(),
  },
  { table: 'stock_transfers', clean: (p) => p.stockTransfer.deleteMany() },
  { table: 'tenant_api_keys', clean: (p) => p.tenantApiKey.deleteMany() },
  {
    table: 'tenant_inspection_catalogue_activations',
    clean: (p) => p.tenantInspectionCatalogueActivation.deleteMany(),
  },
  {
    table: 'inspection_catalogue_versions',
    clean: (p) => p.inspectionCatalogueVersion.deleteMany(),
  },
  {
    table: 'tyre_set_outbound_assignments',
    clean: (p) => p.tyreSetOutboundAssignment.deleteMany(),
  },
  {
    table: 'tyre_set_preparations',
    clean: (p) => p.tyreSetPreparation.deleteMany(),
  },
  {
    table: 'tyre_set_disposals',
    clean: (p) => p.tyreSetDisposal.deleteMany(),
  },
  {
    table: 'tyre_set_documents',
    clean: (p) => p.tyreSetDocument.deleteMany(),
  },
  { table: 'tyre_set_events', clean: (p) => p.tyreSetEvent.deleteMany() },
  { table: 'tyre_sets', clean: (p) => p.tyreSet.deleteMany() },
  {
    table: 'tyre_set_sequences',
    clean: (p) => p.tyreSetSequence.deleteMany(),
  },
  {
    table: 'tyre_storage_settings',
    clean: (p) => p.tyreStorageSettings.deleteMany(),
  },
  {
    table: 'voice_translation_settings',
    clean: (p) => p.voiceTranslationSettings.deleteMany(),
  },
  {
    table: 'warranty_claim_documents',
    clean: (p) => p.warrantyClaimDocument.deleteMany(),
  },
  {
    table: 'warranty_claim_lines',
    clean: (p) => p.warrantyClaimLine.deleteMany(),
  },
  {
    table: 'vehicle_sale_lines',
    clean: (p) => p.vehicleSaleLine.deleteMany(),
  },
  {
    table: 'workshop_task_line_items',
    clean: (p) => p.workshopTaskLineItem.deleteMany(),
  },
  {
    table: 'standard_fee_dismissals',
    clean: (p) => p.standardFeeDismissal.deleteMany(),
  },
  { table: 'standard_fees', clean: (p) => p.standardFee.deleteMany() },
  {
    table: 'inventory_price_operations',
    clean: (p) => p.inventoryPriceOperation.deleteMany(),
  },
  {
    table: 'labor_package_items',
    clean: (p) => p.laborPackageItem.deleteMany(),
  },
  {
    table: 'labor_package_versions',
    clean: (p) => p.laborPackageVersion.deleteMany(),
  },
  {
    table: 'parts_price_rules',
    clean: (p) => p.partsPriceRule.deleteMany(),
  },
  {
    table: 'parts_price_list_items',
    clean: (p) => p.partsPriceListItem.deleteMany(),
  },
  {
    table: 'parts_price_lists',
    clean: (p) => p.partsPriceList.deleteMany(),
  },
  {
    table: 'warranty_brand_settings',
    clean: (p) => p.warrantyBrandSetting.deleteMany(),
  },
  {
    table: 'cost_bearer_payers',
    clean: (p) => p.costBearerPayer.deleteMany(),
  },
  { table: 'labor_packages', clean: (p) => p.laborPackage.deleteMany() },
  { table: 'catalog_items', clean: (p) => p.catalogItem.deleteMany() },
  {
    table: 'parts_groups',
    clean: (p) => p.partsGroup.deleteMany(),
  },
  {
    table: 'workshop_opening_hours',
    clean: (p) => p.workshopOpeningHour.deleteMany(),
  },
  { table: 'workshop_holidays', clean: (p) => p.workshopHoliday.deleteMany() },
  { table: 'site_memberships', clean: (p) => p.siteMembership.deleteMany() },
  { table: 'domain_events', clean: (p) => p.domainEvent.deleteMany() },
  {
    table: 'accounting_manual_bookings',
    clean: (p) => p.accountingManualBooking.deleteMany(),
  },
  {
    table: 'accounting_exports',
    clean: (p) => p.accountingExport.deleteMany(),
  },
  {
    table: 'legal_entity_accounting_profiles',
    clean: (p) => p.legalEntityAccountingProfile.deleteMany(),
  },
  {
    table: 'legal_entity_bank_accounts',
    clean: (p) => p.legalEntityBankAccount.deleteMany(),
  },
  { table: 'margin_rules', clean: (p) => p.marginRule.deleteMany() },
  { table: 'revenue_groups', clean: (p) => p.revenueGroup.deleteMany() },
  { table: 'finance_settings', clean: (p) => p.financeSettings.deleteMany() },
  {
    table: 'e_invoice_channel_approvals',
    clean: (p) => p.eInvoiceChannelApproval.deleteMany(),
  },
  {
    table: 'e_invoice_release_evidence',
    clean: (p) => p.eInvoiceReleaseEvidence.deleteMany(),
  },
  {
    table: 'e_invoice_recipient_requirements',
    clean: (p) => p.eInvoiceRecipientRequirement.deleteMany(),
  },
  {
    table: 'legal_entity_e_invoice_approvals',
    clean: (p) => p.legalEntityEInvoiceApproval.deleteMany(),
  },
  {
    table: 'legal_entity_e_invoice_settings',
    clean: (p) => p.legalEntityEInvoiceSetting.deleteMany(),
  },
  {
    table: 'legal_entity_finance_settings',
    clean: (p) => p.legalEntityFinanceSettings.deleteMany(),
  },
  {
    table: 'catalog_provider_settings',
    clean: (p) => p.catalogProviderSettings.deleteMany(),
  },
  { table: 'labor_fitments', clean: (p) => p.laborFitment.deleteMany() },
  {
    table: 'labor_rate_changes',
    clean: (p) => p.laborRateChange.deleteMany(),
  },
  { table: 'labor_operations', clean: (p) => p.laborOperation.deleteMany() },
  {
    table: 'labor_categories',
    clean: async (p) => {
      await p.laborCategory.deleteMany({ where: { parent_id: { not: null } } });
      await p.laborCategory.deleteMany();
    },
  },
  { table: 'push_devices', clean: (p) => p.pushDevice.deleteMany() },
  {
    table: 'push_role_defaults',
    clean: (p) => p.pushRoleDefault.deleteMany(),
  },
  {
    table: 'push_preferences',
    clean: (p) => p.pushPreference.deleteMany(),
  },
  {
    table: 'notification_outbox',
    clean: (p) => p.notificationOutbox.deleteMany(),
  },
  {
    table: 'voice_note_rate_limits',
    clean: (p) => p.voiceNoteRateLimit.deleteMany(),
  },
  { table: 'vehicle_parties', clean: (p) => p.vehicleParty.deleteMany() },
  {
    table: 'follow_up_entries',
    clean: (p) => p.followUpEntry.deleteMany(),
  },
  { table: 'vehicle_notices', clean: (p) => p.vehicleNotice.deleteMany() },
  {
    table: 'vehicle_mileage_entries',
    clean: (p) => p.vehicleMileageEntry.deleteMany(),
  },
  {
    table: 'customer_collection_contacts',
    clean: (p) => p.customerCollectionContact.deleteMany(),
  },
  {
    table: 'pickerl_contact_logs',
    clean: (p) => p.pickerlContactLog.deleteMany(),
  },
  {
    table: 'pickerl_hidden_vehicles',
    clean: (p) => p.pickerlHiddenVehicle.deleteMany(),
  },
  {
    table: 'customer_merges',
    clean: (p) => p.customerMerge.deleteMany(),
  },
  {
    table: 'customer_dunning_blocks',
    clean: (p) => p.customerDunningBlock.deleteMany(),
  },
  {
    table: 'staff_tasks',
    clean: (p) => p.staffTask.deleteMany(),
  },
  {
    table: 'customer_notes',
    clean: (p) => p.customerNote.deleteMany(),
  },
  {
    table: 'vehicle_inspection_records',
    clean: (p) => p.vehicleInspectionRecord.deleteMany(),
  },
  {
    table: 'vehicle_trade_in_revaluations',
    clean: (p) => p.vehicleTradeInRevaluation.deleteMany(),
  },
  {
    table: 'vehicle_test_drives',
    clean: (p) => p.vehicleTestDrive.deleteMany(),
  },
  {
    table: 'vehicle_sale_financings',
    clean: (p) => p.vehicleSaleFinancing.deleteMany(),
  },
  {
    // ON DELETE RESTRICT on trade_in_purchase_id, vehicle_id and customer_id:
    // every sale has to go before its purchase, vehicle and customer.
    table: 'vehicle_sales',
    clean: async (p) => {
      await p.vehicleSale.deleteMany({
        where: {
          tenant: { is: { slug: 'default-workshop' } },
          sale_number: { in: [...DEMO_GEWAHRLEISTUNG_SALE_NUMBERS] },
        },
      });
      await p.vehicleSale.deleteMany();
    },
  },
  {
    table: 'vehicle_listing_channel_dms_syncs',
    clean: (p) => p.vehicleListingChannelDmsSync.deleteMany(),
  },
  {
    table: 'vehicle_listing_photos',
    clean: (p) => p.vehicleListingPhoto.deleteMany(),
  },
  {
    table: 'vehicle_listing_channels',
    clean: (p) => p.vehicleListingChannel.deleteMany(),
  },
  {
    table: 'vehicle_listing_push_settings',
    clean: (p) => p.vehicleListingPushSettings.deleteMany(),
  },
  {
    table: 'vehicle_listings',
    clean: (p) => p.vehicleListing.deleteMany(),
  },
  {
    table: 'vehicle_equipment_selections',
    clean: (p) => p.vehicleEquipmentSelection.deleteMany(),
  },
  {
    table: 'vehicle_transport_claims',
    clean: (p) => p.vehicleTransportClaim.deleteMany(),
  },
  {
    table: 'vehicle_arrival_damages',
    clean: (p) => p.vehicleArrivalDamage.deleteMany(),
  },
  {
    table: 'vehicle_arrival_checks',
    clean: (p) => p.vehicleArrivalCheck.deleteMany(),
  },
  {
    table: 'vehicle_equipment_free_text_items',
    clean: (p) => p.vehicleEquipmentFreeTextItem.deleteMany(),
  },
  {
    table: 'external_inspection_results',
    clean: (p) => p.externalInspectionResult.deleteMany(),
  },
  {
    table: 'inspection_exchange_imports',
    clean: (p) => p.inspectionExchangeImport.deleteMany(),
  },
  {
    table: 'inspection_report_identities',
    clean: (p) => p.inspectionReportIdentity.deleteMany(),
  },
  { table: 'vehicle_documents', clean: (p) => p.vehicleDocument.deleteMany() },
  { table: 'vehicle_media', clean: (p) => p.vehicleMedia.deleteMany() },
  {
    table: 'vehicle_purchase_loan_amounts',
    clean: (p) => p.vehiclePurchaseLoanAmount.deleteMany(),
  },
  {
    table: 'vehicle_purchase_loans',
    clean: (p) => p.vehiclePurchaseLoan.deleteMany(),
  },
  {
    table: 'vehicle_order_documents',
    clean: (p) => p.vehicleOrderDocument.deleteMany(),
  },
  {
    table: 'vehicle_order_customer_changes',
    clean: (p) => p.vehicleOrderCustomerChange.deleteMany(),
  },
  {
    table: 'vehicle_order_date_changes',
    clean: (p) => p.vehicleOrderDateChange.deleteMany(),
  },
  {
    table: 'vehicle_order_options',
    clean: (p) => p.vehicleOrderOption.deleteMany(),
  },
  { table: 'vehicle_orders', clean: (p) => p.vehicleOrder.deleteMany() },
  {
    table: 'vehicle_purchase_contract_versions',
    clean: (p) => p.vehiclePurchaseContractVersion.deleteMany(),
  },
  {
    table: 'vehicle_purchases',
    clean: async (p) => {
      await p.vehiclePurchase.deleteMany({
        where: {
          tenant: { is: { slug: 'default-workshop' } },
          purchase_number: { in: [...DEMO_GEWAHRLEISTUNG_PURCHASE_NUMBERS] },
        },
      });
      await p.vehiclePurchase.deleteMany();
    },
  },
  {
    table: 'inspection_source_connections',
    clean: (p) => p.inspectionSourceConnection.deleteMany(),
  },
  {
    table: 'ended_session_lineages',
    clean: (p) => p.endedSessionLineage.deleteMany(),
  },
  {
    table: 'dashboard_widget_defaults_offers',
    clean: (p) => p.dashboardWidgetDefaultsOffer.deleteMany(),
  },
  {
    table: 'dashboard_hidden_cards',
    clean: (p) => p.dashboardHiddenCards.deleteMany(),
  },
  { table: 'dashboard_widgets', clean: (p) => p.dashboardWidget.deleteMany() },
  { table: 'saved_views', clean: (p) => p.savedView.deleteMany() },
  { table: 'saved_view_imports', clean: (p) => p.savedViewImport.deleteMany() },
  {
    table: 'tenant_member_role_assignments',
    clean: (p) => p.tenantMemberRoleAssignment.deleteMany(),
  },
  { table: 'tenant_members', clean: (p) => p.tenantMember.deleteMany() },
  { table: 'tenant_roles', clean: (p) => p.tenantRole.deleteMany() },
  {
    table: 'workshop_command_presets',
    clean: (p) => p.workshopCommandPreset.deleteMany(),
  },
  {
    table: 'workshop_command_sessions',
    clean: (p) => p.workshopCommandSession.deleteMany(),
  },
  {
    table: 'workshop_distance_contracts',
    clean: (p) => p.workshopDistanceContract.deleteMany(),
  },
  {
    table: 'workshop_estimate_approvals',
    clean: (p) => p.workshopEstimateApproval.deleteMany(),
  },
  {
    table: 'customer_privacy_notice_receipts',
    clean: (p) => p.customerPrivacyNoticeReceipt.deleteMany(),
  },
  {
    table: 'signature_request_events',
    clean: (p) => p.signatureRequestEvent.deleteMany(),
  },
  {
    table: 'signature_requests',
    clean: (p) => p.signatureRequest.deleteMany(),
  },
  {
    table: 'privacy_declaration_template_versions',
    clean: (p) => p.privacyDeclarationTemplateVersion.deleteMany(),
  },
  {
    table: 'privacy_declaration_templates',
    clean: (p) => p.privacyDeclarationTemplate.deleteMany(),
  },
  {
    table: 'autosign_connections',
    clean: (p) => p.autosignConnection.deleteMany(),
  },
  {
    table: 'workshop_estimate_approval_tokens',
    clean: (p) => p.workshopEstimateApprovalToken.deleteMany(),
  },
  {
    table: 'workshop_estimate_brand_asset_references',
    clean: (p) => p.workshopEstimateBrandAssetReference.deleteMany(),
  },
  {
    table: 'document_brand_assets',
    clean: (p) => p.documentBrandAsset.deleteMany(),
  },
  {
    table: 'workshop_estimate_overruns',
    clean: (p) => p.workshopEstimateOverrun.deleteMany(),
  },
  {
    table: 'workshop_estimate_sequences',
    clean: (p) => p.workshopEstimateSequence.deleteMany(),
  },
  {
    table: 'workshop_estimate_versions',
    clean: (p) => p.workshopEstimateVersion.deleteMany(),
  },
  {
    table: 'workshop_estimates',
    clean: (p) => p.workshopEstimate.deleteMany(),
  },
  {
    table: 'workshop_inspection_items',
    clean: (p) => p.workshopInspectionItem.deleteMany(),
  },
  {
    table: 'inspection_template_items',
    clean: (p) => p.inspectionTemplateItem.deleteMany(),
  },
  { table: 'workshop_media', clean: (p) => p.workshopMedia.deleteMany() },
  {
    table: 'workshop_check_in_addenda',
    clean: (p) => p.workshopCheckInAddendum.deleteMany(),
  },
  { table: 'workshop_check_ins', clean: (p) => p.workshopCheckIn.deleteMany() },
  {
    table: 'workshop_repair_orders',
    clean: (p) => p.workshopRepairOrder.deleteMany(),
  },
  {
    table: 'workshop_inspections',
    clean: (p) => p.workshopInspection.deleteMany(),
  },
  {
    table: 'inspection_templates',
    clean: (p) => p.inspectionTemplate.deleteMany(),
  },
  {
    table: 'workshop_safety_defects',
    clean: (p) => p.workshopSafetyDefect.deleteMany(),
  },
  {
    table: 'workshop_voice_note_drafts',
    clean: (p) => p.workshopVoiceNoteDraft.deleteMany(),
  },
  { table: 'workshop_tasks', clean: (p) => p.workshopTask.deleteMany() },
  { table: 'warranty_claims', clean: (p) => p.warrantyClaim.deleteMany() },
  {
    table: 'workshop_order_visits',
    clean: (p) => p.workshopOrderVisit.deleteMany(),
  },
  {
    table: 'warranty_approval_requests',
    clean: (p) => p.warrantyApprovalRequest.deleteMany(),
  },
  { table: 'workshop_orders', clean: (p) => p.workshopOrder.deleteMany() },
  { table: 'vehicles', clean: (p) => p.vehicle.deleteMany() },
  {
    table: 'vehicle_equipment_options',
    clean: (p) => p.vehicleEquipmentOption.deleteMany(),
  },
  {
    table: 'catalog_oem_concern_makes',
    clean: (p) => p.catalogOemConcernMake.deleteMany(),
  },
  {
    table: 'catalog_oem_concerns',
    clean: (p) => p.catalogOemConcern.deleteMany(),
  },
  {
    table: 'vehicle_make_aliases',
    clean: (p) => p.vehicleMakeAlias.deleteMany(),
  },
  {
    table: 'customers',
    clean: async (p) => {
      await p.customer.deleteMany({
        where: {
          tenant: { is: { slug: 'default-workshop' } },
          email: { in: [...DEMO_GEWAHRLEISTUNG_CUSTOMER_EMAILS] },
        },
      });
      await p.customer.deleteMany();
    },
  },
  {
    table: 'vendor_order_settings',
    clean: (p) => p.vendorOrderSetting.deleteMany(),
  },
  {
    table: 'order_file_formats',
    clean: (p) => p.orderFileFormat.deleteMany(),
  },
  {
    table: 'parts_price_groups',
    clean: (p) => p.partsPriceGroup.deleteMany(),
  },
  { table: 'vendors', clean: (p) => p.vendor.deleteMany() },
  { table: 'brands', clean: (p) => p.brand.deleteMany() },
  {
    table: 'http_idempotency_keys',
    clean: (p) => p.httpIdempotencyKey.deleteMany(),
  },
  {
    table: 'workshop_booking_request_idempotency',
    clean: (p) => p.workshopBookingRequestIdempotency.deleteMany(),
  },
  {
    table: 'workshop_booking_requests',
    clean: (p) => p.workshopBookingRequest.deleteMany(),
  },
  {
    table: 'workshop_altcha_challenges',
    clean: (p) => p.workshopAltchaChallenge.deleteMany(),
  },
  {
    table: 'workshop_kpi_targets',
    clean: (p) => p.workshopKpiTarget.deleteMany(),
  },
  {
    table: 'workshop_online_booking_settings',
    clean: (p) => p.workshopOnlineBookingSettings.deleteMany(),
  },
  {
    table: 'workshop_appointment_types',
    clean: (p) => p.workshopAppointmentType.deleteMany(),
  },
  { table: 'bays', clean: (p) => p.bay.deleteMany() },
  { table: 'employees', clean: (p) => p.employee.deleteMany() },
  {
    table: 'labor_price_group_rates',
    clean: (p) => p.laborPriceGroupRate.deleteMany(),
  },
  {
    table: 'labor_price_groups',
    clean: (p) => p.laborPriceGroup.deleteMany(),
  },
  { table: 'storage_locations', clean: (p) => p.storageLocation.deleteMany() },
  { table: 'sites', clean: (p) => p.site.deleteMany() },
  { table: 'legal_entities', clean: (p) => p.legalEntity.deleteMany() },
  {
    table: 'custom_field_definitions',
    clean: (p) => p.customFieldDefinition.deleteMany(),
  },
  { table: 'tenants', clean: (p) => p.tenant.deleteMany() },
];

async function getExistingTables(
  prisma: SeedPrismaClient,
): Promise<Set<string>> {
  // eslint-disable-next-line no-restricted-syntax -- Schema inspection to discover existing tables in database
  const result = await prisma.$queryRaw<Array<{ table_name: string }>>`
    SELECT table_name FROM information_schema.tables WHERE table_schema = 'public';
  `;
  return new Set((result || []).map((row) => row.table_name));
}

/**
 * Cleans all database tables in topological order to satisfy foreign key constraints.
 * Replaces iterative single tableExists checks with a single query to information_schema.
 */
export async function cleanDb(prisma: SeedPrismaClient): Promise<string[]> {
  console.log('Cleaning database...');
  const existingTables = await getExistingTables(prisma);
  const cleaned: string[] = [];

  const runCleaners = async (client: SeedPrismaClient) => {
    for (const cleaner of TABLE_CLEANERS) {
      if (existingTables.has(cleaner.table)) {
        await cleaner.clean(client);
        cleaned.push(cleaner.table);
      }
    }
  };

  if (typeof prisma.$transaction === 'function') {
    await prisma.$transaction(async (tx) => {
      await enableLegacyMigrationPurgeFlag(tx);
      await runCleaners(tx as SeedPrismaClient);
    });
  } else {
    await runCleaners(prisma);
  }

  return cleaned;
}
