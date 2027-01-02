import type { Prisma } from '@prisma/client';
import { CUSTOMER_CREATE_IDEMPOTENCY_SCOPE } from '../customer-create-idempotency.service.js';
import { lockWorkshopTasks } from '../../purchase/purchase-lock.helpers.js';
import { mergeEInvoiceRequirements } from './customer-merge.e-invoice.js';
import type { CustomerMergePair } from './customer-merge.types.js';

/**
 * Every model with a relation to `Customer` and therefore handled by the merge (master data and consent tables in
 * their own helpers). The schema guard spec fails when a new one is missing.
 */
export const CUSTOMER_MERGE_REFERENCE_MODELS = [
  'CostBearerPayer',
  'CustomerCommunicationState',
  'CustomerConsent',
  'CustomerConsentUnsubscribeToken',
  'CustomerContactPoint',
  'CustomerDunningBlock',
  'CustomerMerge',
  'CustomerNote',
  'DunningNotice',
  'CustomerAdvance',
  'CustomerPrivacyNoticeReceipt',
  'EInvoiceRecipientRequirement',
  'Invoice',
  'LegacyDocument',
  'LoanerBooking',
  'PickerlContactLog',
  'CustomerCollectionContact',
  'RegistrationDocumentIntake',
  'SalesDelivery',
  'SalesOrder',
  'SignatureRequest',
  'StaffTask',
  'TyreSet',
  'Vehicle',
  'VehicleDeposit',
  'VehicleOrder',
  'VehicleOrderCustomerChange',
  'VehicleOrderDocument',
  'VehicleParty',
  'VehiclePurchase',
  'VehicleSale',
  'VehicleSaleFinancing',
  'VehicleTestDrive',
  'WorkshopOrder',
  'WorkshopTask',
] as const;

/** Two dunning blocks become one: an open end wins, else the later date. */
async function mergeDunningBlock(
  tx: Prisma.TransactionClient,
  { tenantId, sourceId, targetId }: CustomerMergePair,
): Promise<void> {
  const blocks = await tx.customerDunningBlock.findMany({
    where: { tenant_id: tenantId, customer_id: { in: [sourceId, targetId] } },
  });
  const source = blocks.find((block) => block.customer_id === sourceId);
  if (!source) return;
  const target = blocks.find((block) => block.customer_id === targetId);
  if (!target) {
    await tx.customerDunningBlock.updateMany({
      where: { tenant_id: tenantId, id: source.id },
      data: { customer_id: targetId },
    });
    return;
  }
  const sourceLastsLonger =
    target.block_until !== null &&
    (source.block_until === null || source.block_until > target.block_until);
  if (sourceLastsLonger) {
    await tx.customerDunningBlock.updateMany({
      where: { tenant_id: tenantId, id: target.id },
      data: { block_until: source.block_until, reason: source.reason },
    });
  }
  await tx.customerDunningBlock.deleteMany({
    where: { tenant_id: tenantId, id: source.id },
  });
}

/** Before the workshop orders: work that holds a task goes on to lock its order row. */
async function lockPayerTasks(
  tx: Prisma.TransactionClient,
  { tenantId, sourceId }: CustomerMergePair,
): Promise<void> {
  const tasks = await tx.workshopTask.findMany({
    where: { tenant_id: tenantId, payer_customer_id: sourceId },
    select: { id: true },
  });
  await lockWorkshopTasks(
    tx,
    tenantId,
    tasks.map((task) => task.id),
  );
}

/** Re-points every record of the source to the target. Issued documents keep their stored snapshot. */
export async function moveCustomerRecords(
  tx: Prisma.TransactionClient,
  pair: CustomerMergePair,
): Promise<void> {
  const { tenantId, sourceId, targetId } = pair;
  const where = { tenant_id: tenantId, customer_id: sourceId };
  const data = { customer_id: targetId };

  await lockPayerTasks(tx, pair);
  await tx.vehicle.updateMany({ where, data });
  await tx.vehicle.updateMany({
    where: { tenant_id: tenantId, reserved_for_customer_id: sourceId },
    data: { reserved_for_customer_id: targetId },
  });
  // The money follows the reservation and the sale, so the target's sale still credits it (AUT-4444).
  // site-scope-exempt: a customer merge moves records of every site (AUT-2821)
  await tx.vehicleDeposit.updateMany({ where, data });
  // AUT-2925: money received without an invoice moves with the customer.
  // site-scope-exempt: a customer merge moves records of every site (AUT-2821)
  await tx.customerAdvance.updateMany({ where, data });
  await tx.vehicleParty.updateMany({ where, data });
  // AUT-3649: the same person, so their files must not look like a previous holder's.
  await tx.vehicleDocument.updateMany({
    where: { tenant_id: tenantId, holder_customer_id: sourceId },
    data: { holder_customer_id: targetId },
  });
  // AUT-4548: the order, its history and its signed PDFs move together.
  // site-scope-exempt: a customer merge moves records of every site (AUT-2821)
  await tx.vehicleOrder.updateMany({ where, data });
  await tx.vehicleOrderCustomerChange.updateMany({ where, data });
  await tx.vehicleOrderDocument.updateMany({ where, data });
  // site-scope-exempt: a customer merge moves records of every site (AUT-2821)
  await tx.vehiclePurchase.updateMany({ where, data });
  // site-scope-exempt: a customer merge moves records of every site (AUT-2821)
  await tx.vehiclePurchase.updateMany({
    where: { tenant_id: tenantId, previous_owner_customer_id: sourceId },
    data: { previous_owner_customer_id: targetId },
  });
  // site-scope-exempt: a customer merge moves records of every site (AUT-2821)
  await tx.vehicleSale.updateMany({ where, data });
  await tx.vehicleSaleFinancing.updateMany({
    where: { tenant_id: tenantId, driver_customer_id: sourceId },
    data: { driver_customer_id: targetId },
  });
  // site-scope-exempt: a customer merge moves records of every site (AUT-2821)
  await tx.vehicleTestDrive.updateMany({ where, data });
  // site-scope-exempt: a customer merge moves records of every site (AUT-2821)
  await tx.salesOrder.updateMany({ where, data });
  // site-scope-exempt: a customer merge moves records of every site (AUT-2821)
  await tx.salesOrder.updateMany({
    where: { tenant_id: tenantId, bill_to_customer_id: sourceId },
    data: { bill_to_customer_id: targetId },
  });
  // AUT-4530: every delivery, billed or not: the source record is deleted.
  // site-scope-exempt: a customer merge moves records of every site (AUT-2821)
  await tx.salesDelivery.updateMany({ where, data });
  // site-scope-exempt: a customer merge moves records of every site (AUT-2821)
  await tx.salesDelivery.updateMany({
    where: { tenant_id: tenantId, recipient_customer_id: sourceId },
    data: { recipient_customer_id: targetId },
  });
  // site-scope-exempt: a customer merge moves records of every site (AUT-2821)
  await tx.workshopOrder.updateMany({ where, data });
  // site-scope-exempt: a customer merge moves records of every site (AUT-2821)
  await tx.workshopOrder.updateMany({
    where: { tenant_id: tenantId, bill_to_customer_id: sourceId },
    data: { bill_to_customer_id: targetId },
  });
  // site-scope-exempt: a customer merge moves records of every site (AUT-2821)
  await tx.workshopOrder.updateMany({
    where: { tenant_id: tenantId, approver_customer_id: sourceId },
    data: { approver_customer_id: targetId },
  });
  // The withdrawal receipt must reach the customer who concluded the contract (AUT-4239).
  await tx.workshopDistanceContract.updateMany({
    where: { tenant_id: tenantId, concluding_customer_id: sourceId },
    data: { concluding_customer_id: targetId },
  });
  await tx.invoice.updateMany({ where, data });
  // The stored snapshot keeps the customer data of the approval.
  await tx.dunningNotice.updateMany({ where, data });
  await tx.legacyDocument.updateMany({ where, data });
  await tx.legacyDocument.updateMany({
    where: { tenant_id: tenantId, bill_to_customer_id: sourceId },
    data: { bill_to_customer_id: targetId },
  });
  await tx.loanerBooking.updateMany({ where, data });
  await tx.tyreSet.updateMany({ where, data });
  // A marked disposal stays valid when its consenting customer is merged (AUT-4168).
  await tx.tyreSetDisposal.updateMany({
    where: { tenant_id: tenantId, consent_customer_id: sourceId },
    data: { consent_customer_id: targetId },
  });
  // The owner history of a set names both sides, also after one of them was merged (AUT-4161).
  await tx.tyreSetEvent.updateMany({
    where: { tenant_id: tenantId, from_customer_id: sourceId },
    data: { from_customer_id: targetId },
  });
  await tx.tyreSetEvent.updateMany({
    where: { tenant_id: tenantId, to_customer_id: sourceId },
    data: { to_customer_id: targetId },
  });
  await tx.costBearerPayer.updateMany({
    where: { tenant_id: tenantId, payer_customer_id: sourceId },
    data: { payer_customer_id: targetId },
  });
  await tx.workshopTask.updateMany({
    where: { tenant_id: tenantId, payer_customer_id: sourceId },
    data: { payer_customer_id: targetId },
  });
  await tx.customerNote.updateMany({ where, data });
  // site-scope-exempt: a customer merge moves records of every site (AUT-2821)
  await tx.staffTask.updateMany({ where, data });
  await tx.signatureRequest.updateMany({ where, data });
  await tx.customerPrivacyNoticeReceipt.updateMany({ where, data });
  await tx.pickerlContactLog.updateMany({ where, data });
  await tx.customerCollectionContact.updateMany({ where, data });
  await tx.pickerlHiddenVehicle.updateMany({ where, data });
  await tx.registrationDocumentIntake.updateMany({
    where: { tenant_id: tenantId, applied_customer_id: sourceId },
    data: { applied_customer_id: targetId },
  });
  await mergeDunningBlock(tx, pair);
  await mergeEInvoiceRequirements(tx, pair);

  await tx.customer.updateMany({
    where: {
      tenant_id: tenantId,
      default_bill_to_customer_id: sourceId,
      id: { not: targetId },
    },
    data: { default_bill_to_customer_id: targetId },
  });
  // A later import of the source's external id must update the target instead of creating a new customer.
  await tx.externalIdMapping.updateMany({
    where: {
      tenant_id: tenantId,
      entity_type: 'CUSTOMER',
      entity_id: sourceId,
    },
    data: { entity_id: targetId },
  });
  await tx.notificationOutbox.updateMany({
    where: {
      tenant_id: tenantId,
      source_entity_type: 'Customer',
      source_entity_id: sourceId,
    },
    data: { source_entity_id: targetId },
  });
  await tx.httpIdempotencyKey.deleteMany({
    where: {
      tenant_id: tenantId,
      scope: CUSTOMER_CREATE_IDEMPOTENCY_SCOPE,
      resource_id: sourceId,
    },
  });
}
