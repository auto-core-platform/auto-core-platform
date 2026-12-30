import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const schema = readFileSync(
  join(process.cwd(), 'prisma', 'schema.prisma'),
  'utf8',
);

/**
 * AUT-4820: every foreign key needs an index that starts with the parent key, or with
 * (tenant_id, parent key) when the foreign key itself contains tenant_id. A single-column key is
 * not served by (tenant_id, key): Prisma reads relations by the key columns only.
 * New foreign keys get an index; the lists below may only shrink.
 */
const JUSTIFIED: Readonly<Record<string, string>> = {
  'CashRegisterUser.user->User':
    'users are never hard-deleted; reads go by register',
  'CatalogOemConcernMake.concern->CatalogOemConcern':
    'small settings table, read by brand',
  'CostBearerPayer.brand->Brand': 'small settings table',
  'CostBearerPayer.legal_entity->LegalEntity': 'small settings table',
  'LeaveNotice.leave_request->LeaveRequest':
    'few rows per employee, read by (tenant_id, employee_id)',
  'SupplierReturnRule.brand->Brand': 'small settings table',
  'VehicleValuationSnapshot.vehicle->Vehicle':
    'reads filter (tenant_id, vehicle_id), which is indexed',
  'VendorOrderSetting.brand->Brand':
    'small settings table, one row per vendor and brand',
  'WorkshopOrder.customer->Customer':
    'idx_workshop_orders_customer_id exists in SQL, not in schema.prisma',
  'WorkshopOrder.vehicle->Vehicle':
    'idx_workshop_orders_vehicle_id exists in SQL, not in schema.prisma',
};

/**
 * References to User: users are never hard-deleted, so no parent delete checks these keys. Reads by
 * user were not reviewed one by one.
 */
const USER_REFERENCES: readonly string[] = [
  'AccountingManualBooking.marked_by->User',
  'AutosignConnection.avv_confirmed_by_user->User',
  'AutosignConnection.created_by_user->User',
  'BankExportBatch.created_by_user->User',
  'BankStatementImport.uploaded_by_user->User',
  'CreditNoteRequest.requested_by->User',
  'DocumentBrandExtraction.requested_by_user->User',
  'DocumentBrandProfile.confirmedByUser->User',
  'InventoryCount.cancelled_by->User',
  'InventoryCount.completed_by->User',
  'InventoryCount.created_by->User',
  'InventoryCount.opened_by->User',
  'InventoryCount.posted_by->User',
  'InventoryCountEntry.counted_by->User',
  'InvoiceWriteOff.created_by_user->User',
  'Payment.recorded_by_user->User',
  'PrivacyDeclarationTemplateVersion.created_by_user->User',
  'PrivacyDeclarationTemplateVersion.published_by_user->User',
  'PurchaseInvoice.cancelled_by_user->User',
  'PurchaseInvoice.created_by_user->User',
  'PurchaseInvoice.posted_by_user->User',
  'PurchaseInvoicePayment.cancelled_by_user->User',
  'PurchaseInvoicePayment.recorded_by_user->User',
  'PurchaseOrderReplacement.created_by_user->User',
  'PurchaseReceipt.received_by_user->User',
  'PurchaseReceipt.reversed_by_user->User',
  'PushDevice.user->User',
  'PushPreference.user->User',
  'RegistrationDocumentIntake.capturedByUser->User',
  'SalesOrderItemPick.user->User',
  'SavedView.owner->User',
  'ScannerReceipt.user->User',
  'ScannerUserLink.user->User',
  'ScannerWrite.user->User',
  'SignatureRequest.created_by_user->User',
  'SignatureRequestEvent.actor_user->User',
  'SiteMembership.user->User',
  'StockTransfer.approvedBy->User',
  'StockTransfer.receivedBy->User',
  'StockTransfer.requestedBy->User',
  'StockTransfer.shippedBy->User',
  'TenantApiKey.created_by->User',
  'TenantApiKey.revoked_by->User',
  'VehicleDeposit.received_by->User',
  'VehicleDeposit.resolved_by->User',
  'VehicleDocument.deleted_by->User',
  'VehicleDocument.uploaded_by->User',
  'VehicleMedia.created_by->User',
  'VehicleNovaEntry.created_by_user->User',
  'VehiclePurchasePayment.cancelled_by_user->User',
  'VehiclePurchasePayment.recorded_by_user->User',
  'VendorCreditNote.created_by_user->User',
  'WebhookEndpoint.created_by->User',
  'WebhookEndpoint.revoked_by->User',
  'WorkshopBookingRequest.decided_by->User',
  'WorkshopEstimateApproval.recorded_by_user->User',
  'WorkshopEstimateApproval.revoked_by_user->User',
  'WorkshopEstimateOverrun.notified_by_user->User',
  'WorkshopEstimateVersion.sent_by_user->User',
];

/**
 * References that existed before AUT-4820 and were not reviewed one by one. Do not add to this list;
 * add the index instead.
 */
const PENDING: readonly string[] = [
  'AgentActionLog.reverted_by_log->AgentActionLog',
  'BankLegacyFiling.export_batch->BankExportBatch',
  'BankLegacyFiling.reversal_batch->BankExportBatch',
  'BankTransaction.statement_import->BankStatementImport',
  'CashClosing.register->CashRegister',
  'CashMovementLine.movement->CashMovement',
  'CashMovementTender.movement->CashMovement',
  'CashReceiptEvent.movement->CashMovement',
  'CashRegister.legal_entity->LegalEntity',
  'CashSafeEntry.movement->CashMovement',
  'CatalogItem.brand->Brand',
  'CatalogItem.parts_group->PartsGroup',
  'CatalogItem.revenue_group->RevenueGroup',
  'CatalogItem.superseded_by->CatalogItem',
  'CatalogOemConcernMake.brand->Brand',
  'CatalogPriceHistory.catalog_item->CatalogItem',
  'CatalogProviderSettings.defaultLaborCategory->LaborCategory',
  'CostBearerPayer.labor_price_group->LaborPriceGroup',
  'CostBearerPayer.parts_price_group->PartsPriceGroup',
  'CostBearerPayer.payer_customer->Customer',
  'Customer.default_bill_to_customer->Customer',
  'Customer.labor_price_group->LaborPriceGroup',
  'Customer.parts_price_group->PartsPriceGroup',
  'CustomerAdvance.legal_entity->LegalEntity',
  'CustomerAdvance.site->Site',
  'CustomerCommunicationState.customer->Customer',
  'CustomerConsent.contact_point->CustomerContactPoint',
  'CustomerConsentUnsubscribeToken.controller_legal_entity->LegalEntity',
  'CustomerNote.author_member->TenantMember',
  'CustomerPrivacyNoticeReceipt.controller_legal_entity->LegalEntity',
  'CustomerPrivacyNoticeReceipt.template_version->PrivacyDeclarationTemplateVersion',
  'DomainEventConsumerDelivery.domain_event->DomainEvent',
  'DunningNotice.legal_entity->LegalEntity',
  'EInvoiceArtifact.validation->EInvoiceValidation',
  'EInvoiceDocument.legal_entity->LegalEntity',
  'EInvoiceDocument.site->Site',
  'EmployeeWorkSchedule.site->Site',
  'ExternalIdMapping.first_seen_import_job->ImportJob',
  'ExternalInspectionResult.connection->InspectionSourceConnection',
  'ExternalInspectionResult.reportIdentity->InspectionReportIdentity',
  'ExternalInspectionResult.site->Site',
  'FiscalReceipt.original_fiscal_receipt->FiscalReceipt',
  'FiscalReceipt.payment->Payment',
  'FiscalRegister.legal_entity->LegalEntity',
  'FollowUpEntry.actor_member->TenantMember',
  'ImportJob.migration_run->MigrationRun',
  'InspectionCatalogueImport.stagedVersion->InspectionCatalogueVersion',
  'InspectionExchangeEvent.site->Site',
  'InspectionExchangeImport.connection->InspectionSourceConnection',
  'InspectionFindingReference.catalogueVersion->InspectionCatalogueVersion',
  'InspectionFindingReference.site->Site',
  'InspectionMeasurement.deviceSource->InspectionDeviceSource',
  'InspectionMeasurement.measurementIdentity->InspectionMeasurementIdentity',
  'InspectionMeasurement.site->Site',
  'InspectionMeasurement.vehicle->Vehicle',
  'InspectionMeasurementIdentity.deviceSource->InspectionDeviceSource',
  'InspectionMeasurementIdentity.vehicle->Vehicle',
  'InspectionMeasurementIdentity.workshopOrder->WorkshopOrder',
  'InspectionMeasurementImport.deviceSource->InspectionDeviceSource',
  'InspectionMeasurementImport.measurementIdentity->InspectionMeasurementIdentity',
  'InspectionMeasurementImport.vehicle->Vehicle',
  'InspectionReportIdentity.vehicle->Vehicle',
  'InspectionSourceConnection.legal_entity->LegalEntity',
  'InspectionSupportEvent.site->Site',
  'InspectorEvidenceRevision.predecessorRevision->InspectorEvidenceRevision',
  'InventoryCountLine.catalog_item->CatalogItem',
  'InventoryCountLine.location->StorageLocation',
  'InventoryRevaluation.catalog_item->CatalogItem',
  'InventoryStock.catalog_item->CatalogItem',
  'InventoryTransaction.parts_reservation->PartsReservation',
  'InventoryTransaction.reversal_of->InventoryTransaction',
  'InventoryTransaction.stock_transfer->StockTransfer',
  'Invoice.customer->Customer',
  'Invoice.vehicle->Vehicle',
  'Invoice.warranty_claim->WarrantyClaim',
  'InvoiceWriteOff.site->Site',
  'LandingDemoSignInGrant.accessRequest->LandingDemoAccessRequest',
  'LegacyDocument.bill_to_customer->Customer',
  'LegacyDocument.customer->Customer',
  'LegacyDocument.import_job->ImportJob',
  'LegacyDocument.legal_entity->LegalEntity',
  'LegacyDocument.site->Site',
  'LegacyDocument.superseded_by_run->MigrationRun',
  'LegacyDocument.vehicle->Vehicle',
  'LoanerBooking.customer->Customer',
  'LoanerBooking.licence_checked_by->Employee',
  'MarginRule.brand->Brand',
  'MarginRule.revenue_group->RevenueGroup',
  'MigrationRun.legal_entity->LegalEntity',
  'PartsPriceRule.brand->Brand',
  'PartsPriceRule.parts_group->PartsGroup',
  'PartsPriceRule.price_list->PartsPriceList',
  'PartsPriceRule.revenue_group->RevenueGroup',
  'PartsRequisition.vehicle_make_brand->Brand',
  'Payment.bank_export_batch->BankExportBatch',
  'Payment.bank_reversal_batch->BankExportBatch',
  'Payment.site->Site',
  'PickerlContactLog.actor_member->TenantMember',
  'PickerlHiddenVehicle.hidden_by_member->TenantMember',
  'PurchaseInvoice.vendor->Vendor',
  'PurchaseInvoiceLine.purchase_order_item->PurchaseOrderItem',
  'PurchaseOrder.vendor->Vendor',
  'PurchaseOrderItem.catalog_item->CatalogItem',
  'PutawayLine.catalog_item->CatalogItem',
  'RegisterExport.register->CashRegister',
  'RegisterOutage.register->CashRegister',
  'RegisterReceipt.register->CashRegister',
  'RegistrationDocumentIntake.appliedCustomer->Customer',
  'RegistrationDocumentIntake.appliedVehicle->Vehicle',
  'RegistrationDocumentIntake.appliedWorkshopOrder->WorkshopOrder',
  'SalesOrder.customer->Customer',
  'SalesOrder.vehicle->Vehicle',
  'SalesOrderItem.catalog_item->CatalogItem',
  'SalesOrderItemPick.catalog_item->CatalogItem',
  'SalesOrderItemPick.pick_location->StorageLocation',
  'SalesOrderItemPick.source_location->StorageLocation',
  'SalesOrderItemReservation.catalog_item->CatalogItem',
  'ScannerRequestLog.site->Site',
  'ScannerWrite.catalog_item->CatalogItem',
  'SignatureRequest.legal_entity->LegalEntity',
  'SignatureRequest.privacy_template_version->PrivacyDeclarationTemplateVersion',
  'SignatureRequest.site->Site',
  'Site.legal_entity->LegalEntity',
  'StaffTask.assignee_member->TenantMember',
  'StaffTask.site->Site',
  'StandardFee.revenue_group->RevenueGroup',
  'StockTransferLine.catalog_item->CatalogItem',
  'StockTransferLine.dest_location->StorageLocation',
  'StockTransferLine.source_location->StorageLocation',
  'SupplierReturn.vendor->Vendor',
  'TenantInspectionCatalogueActivation.catalogueVersion->InspectionCatalogueVersion',
  'TyreSet.customer->Customer',
  'TyreSet.vehicle->Vehicle',
  'TyreSetEvent.employee->Employee',
  'TyreSetEvent.from_location->StorageLocation',
  'TyreSetEvent.to_location->StorageLocation',
  'Vehicle.customer->Customer',
  'Vehicle.reserved_for_customer->Customer',
  'VehicleArrivalCheck.carrier->Vendor',
  'VehicleDeposit.payment->Payment',
  'VehicleDeposit.site->Site',
  'VehicleEquipmentSelection.option->VehicleEquipmentOption',
  'VehicleInspectionRecord.vehicle->Vehicle',
  'VehicleLedgerEntry.vehicle_purchase->VehiclePurchase',
  'VehicleLedgerEntry.vehicle_sale->VehicleSale',
  'VehicleListingPhoto.media->VehicleMedia',
  'VehicleMakeAlias.brand->Brand',
  'VehicleMedia.site->Site',
  'VehicleNovaEntry.vehicle_purchase->VehiclePurchase',
  'VehicleNovaEntry.vehicle_sale->VehicleSale',
  'VehicleOrder.makeBrand->Brand',
  'VehiclePurchase.customer->Customer',
  'VehiclePurchase.vehicle->Vehicle',
  'VehiclePurchase.vendor->Vendor',
  'VehicleSale.customer->Customer',
  'VehicleSale.vehicle->Vehicle',
  'VehicleTestDrive.site->Site',
  'VehicleTransportClaim.vendor->Vendor',
  'VehicleValuationSnapshot.site->Site',
  'VendorArticle.catalog_item->CatalogItem',
  'VendorArticle.vendor->Vendor',
  'VendorCreditNote.legal_entity->LegalEntity',
  'VendorCreditNote.purchase_invoice->PurchaseInvoice',
  'WebhookDelivery.domain_event->DomainEvent',
  'WorkshopBookingRequest.appointment_type->WorkshopAppointmentType',
  'WorkshopBookingRequest.bay->Bay',
  'WorkshopEstimateApproval.approval_token->WorkshopEstimateApprovalToken',
  'WorkshopOrder.approver_customer->Customer',
  'WorkshopOrder.bill_to_customer->Customer',
  'WorkshopVoiceNoteDraft.accepted_by_employee->Employee',
];

/** Column lists of every index Postgres gets from a model; partial indexes do not count. */
function indexColumns(body: string): string[][] {
  const found: string[][] = [];
  for (const line of body.split('\n').map((l) => l.trim())) {
    const block = line.match(/^@@(?:index|unique|id)\((?:fields:\s*)?\[(.*)\]/);
    if (block && !line.includes('where:')) {
      found.push(columnNames(block[1]));
    }
    const field = line.match(/^(\w+)\s+\S+.*\s@(?:unique|id)\b/);
    if (field) {
      found.push([field[1]]);
    }
  }
  return found;
}

function columnNames(list: string): string[] {
  return list.split(',').map((column) => column.trim().split('(')[0]);
}

function isIndexed(fk: string[], indexes: string[][]): boolean {
  const parentKey = fk.find((column) => column !== 'tenant_id') ?? fk[0];
  return indexes.some(
    ([first, second]) =>
      first === parentKey ||
      (fk.includes('tenant_id') &&
        first === 'tenant_id' &&
        second === parentKey),
  );
}

function findUnindexedForeignKeys(source: string): string[] {
  const found: string[] = [];
  for (const [, model, body] of source.matchAll(
    /^model (\w+) \{([\s\S]*?)^\}/gm,
  )) {
    const indexes = indexColumns(body);
    for (const [, field, target, args] of body.matchAll(
      /^\s*(\w+)\s+(\w+)\??\s+@relation\(([^)]*)\)/gm,
    )) {
      const fields = args.match(/fields:\s*\[([^\]]*)\]/);
      if (fields && !isIndexed(columnNames(fields[1]), indexes)) {
        found.push(`${model}.${field}->${target}`);
      }
    }
  }
  return found;
}

describe('foreign keys have an index on the parent key (AUT-4820)', () => {
  const found = findUnindexedForeignKeys(schema);
  const excepted = [...Object.keys(JUSTIFIED), ...USER_REFERENCES, ...PENDING];

  it('has no foreign key without an index outside the exception lists', () => {
    expect(found.filter((rel) => !excepted.includes(rel))).toEqual([]);
  });

  it('drops indexed or removed foreign keys from the exception lists', () => {
    expect(excepted.filter((rel) => !found.includes(rel))).toEqual([]);
  });

  it.each([
    ['workshop_order', '[tenant_id, workshop_order_id]'],
    ['workshop_task', '[tenant_id, workshop_task_id]'],
    ['invoice', '[invoice_id, tenant_id]'],
  ])('reports the %s key again when %s is removed', (field, columns) => {
    const without = schema.replaceAll(`@@index(${columns})`, '');

    expect(findUnindexedForeignKeys(without).join()).toContain(`.${field}->`);
  });

  it('does not accept (tenant_id, key) for a single-column foreign key', () => {
    const model = [
      'model Line {',
      '  parent Parent @relation(fields: [parent_id], references: [id])',
      '  @@index([tenant_id, parent_id])',
      '}',
    ].join('\n');

    expect(findUnindexedForeignKeys(model)).toEqual(['Line.parent->Parent']);
  });
});

describe('AUT-4820 index migrations', () => {
  const migrations = join(process.cwd(), 'prisma', 'migrations');

  // Prisma runs a file with one statement outside a transaction, which CONCURRENTLY needs.
  it('build each index CONCURRENTLY, one statement per file', () => {
    const statements = readdirSync(migrations)
      .filter((name) => name.includes('_aut4820_'))
      .map((name) =>
        readFileSync(join(migrations, name, 'migration.sql'), 'utf8')
          .replace(/^--.*$/gm, '')
          .split(';')
          .map((sql) => sql.trim())
          .filter(Boolean),
      );

    expect(statements).toHaveLength(17);
    for (const file of statements) {
      expect(file).toEqual([
        expect.stringMatching(/^CREATE INDEX CONCURRENTLY "/),
      ]);
    }
  });
});
