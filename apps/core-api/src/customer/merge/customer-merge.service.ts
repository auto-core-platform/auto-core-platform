import { assertNotWalkInCustomer } from '../walk-in-customer.js';
import { lockSingleTenantTableRow } from '../../purchase/purchase-lock.helpers.js';
import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { AuditLogAction, type Customer, type Prisma } from '@prisma/client';
import { AuditService } from '../../audit/audit.service.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { customerNotFound } from '../customer-not-found.js';
import {
  findMergeBlocker,
  mergeCustomerChanged,
  mergeRefused,
  mergeSameCustomer,
} from './customer-merge.checks.js';
import { mergeCustomerConsents } from './customer-merge.consent.js';
import type {
  CustomerMergeMasterDataDto,
  MergeCustomerDto,
} from './customer-merge.dto.js';
import {
  buildMergedCustomerData,
  resolveFieldSources,
} from './customer-merge.fields.js';
import {
  assertCanChangeCustomerPaymentTerms,
  canChangeCustomerPaymentTerms,
} from '../customer-payment-terms.access.js';
import { moveCustomerRecords } from './customer-merge.moves.js';
import { mergeCustomerPhones } from './customer-merge.phones.js';
import {
  CUSTOMER_PHONE_LIMIT,
  REVEAL_CUSTOMER_PHONES,
} from '../customer-phones.js';
import type { CustomerMergePair } from './customer-merge.types.js';

const MERGE_AUDIT_SOURCE = 'customer.merge';
const MERGE_TRANSACTION_TIMEOUT_MS = 30_000;

type Client = PrismaService | Prisma.TransactionClient;

async function loadPair(
  client: Client,
  tenantId: string,
  sourceId: string,
  targetId: string,
): Promise<{ source: Customer; target: Customer }> {
  if (sourceId === targetId) throw mergeSameCustomer();
  const rows = await client.customer.findMany({
    where: { tenant_id: tenantId, id: { in: [sourceId, targetId] } },
    omit: REVEAL_CUSTOMER_PHONES,
  });
  const source = rows.find((row) => row.id === sourceId);
  const target = rows.find((row) => row.id === targetId);
  if (!source || !target) throw customerNotFound();
  assertNotWalkInCustomer(source);
  assertNotWalkInCustomer(target);
  return { source, target };
}

/**
 * Locks both rows. `FOR UPDATE` also blocks new references to them (their foreign keys need a key share lock);
 * the `updatedAt` guard refuses a row that changed since it was read.
 */
async function lockPair(
  tx: Prisma.TransactionClient,
  source: Customer,
  target: Customer,
): Promise<void> {
  // Id order, so that two merges of the same pair cannot deadlock.
  for (const id of [source.id, target.id].sort()) {
    await lockSingleTenantTableRow(tx, 'customers', source.tenant_id, id);
  }
  const locked: Prisma.BatchPayload[] = [];
  for (const row of [source, target]) {
    locked.push(
      await tx.customer.updateMany({
        where: {
          tenant_id: row.tenant_id,
          id: row.id,
          updatedAt: row.updatedAt,
        },
        data: { updatedAt: new Date() },
      }),
    );
  }
  if (locked.some((result) => result.count !== 1)) throw mergeCustomerChanged();
}

async function countRecords(
  prisma: PrismaService,
  tenantId: string,
  customerId: string,
) {
  const where = { tenant_id: tenantId, customer_id: customerId };
  const billable = {
    tenant_id: tenantId,
    OR: [{ customer_id: customerId }, { bill_to_customer_id: customerId }],
  };
  const [
    vehicles,
    workshopOrders,
    salesOrders,
    invoices,
    legacyDocuments,
    tyreSets,
    notes,
  ] = await Promise.all([
    prisma.vehicle.count({ where }),
    // site-scope-exempt: a customer merge moves records of every site (AUT-2821)
    prisma.workshopOrder.count({ where: billable }),
    // site-scope-exempt: a customer merge moves records of every site (AUT-2821)
    prisma.salesOrder.count({ where: billable }),
    prisma.invoice.count({ where }),
    prisma.legacyDocument.count({ where: billable }),
    prisma.tyreSet.count({ where }),
    prisma.customerNote.count({ where: { ...where, deleted_at: null } }),
  ]);
  return {
    vehicles,
    workshopOrders,
    salesOrders,
    invoices,
    legacyDocuments,
    tyreSets,
    notes,
  };
}

function toMasterData(customer: Customer): CustomerMergeMasterDataDto {
  return {
    id: customer.id,
    company_name: customer.company_name,
    title: customer.title,
    first_name: customer.first_name,
    last_name: customer.last_name,
    title_suffix: customer.title_suffix,
    email: customer.email,
    phone: customer.phone,
    address_street: customer.address_street,
    address_zip: customer.address_zip,
    address_city: customer.address_city,
    vat_id: customer.vat_id,
    payment_terms_days: customer.payment_terms_days,
    payment_terms_text: customer.payment_terms_text,
    payment_mode: customer.payment_mode,
    credit_limit: customer.credit_limit?.toFixed(2) ?? null,
    parts_discount_percent: customer.parts_discount_percent?.toString() ?? null,
    preferred_language: customer.preferred_language,
  };
}

@Injectable()
export class CustomerMergeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly audit: AuditService,
  ) {}

  async preview(sourceId: string, targetId: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const { source, target } = await loadPair(
      this.prisma,
      tenantId,
      sourceId,
      targetId,
    );
    const [sourceCounts, targetCounts, blockedBy] = await Promise.all([
      countRecords(this.prisma, tenantId, sourceId),
      countRecords(this.prisma, tenantId, targetId),
      findMergeBlocker(this.prisma, { tenantId, sourceId, targetId }),
    ]);
    const defaultFieldSources = resolveFieldSources(
      source,
      target,
      {},
      this.paymentTermsOption(),
    );
    return {
      source: { customer: toMasterData(source), counts: sourceCounts },
      target: { customer: toMasterData(target), counts: targetCounts },
      defaultFieldSources,
      phones: mergeCustomerPhones(source, target, defaultFieldSources.phone),
      phoneLimit: CUSTOMER_PHONE_LIMIT,
      blockedBy,
    };
  }

  private paymentTermsOption() {
    const role = this.tenantContext.getAuthenticatedUser()?.role;
    return { canChangePaymentTerms: canChangeCustomerPaymentTerms(role) };
  }

  /** Moves everything of `sourceId` onto the target and removes the source, in one transaction. */
  async merge(sourceId: string, dto: MergeCustomerDto) {
    const tenantId = await this.tenantContext.getTenantId();
    const targetId = dto.targetCustomerId;
    const actorUserId =
      this.tenantContext.getAuthenticatedUser()?.userId ?? null;

    await this.prisma.$transaction(
      async (tx) => {
        const { source, target } = await loadPair(
          tx,
          tenantId,
          sourceId,
          targetId,
        );
        const fieldSources = resolveFieldSources(
          source,
          target,
          dto.fieldSources,
          this.paymentTermsOption(),
        );
        // AUT-2827: taking over the source's terms is a change of the target's terms.
        if (fieldSources.paymentTerms === 'source') {
          assertCanChangeCustomerPaymentTerms(
            source,
            target,
            this.tenantContext.getAuthenticatedUser()?.role,
          );
        }
        await lockPair(tx, source, target);
        const blocker = await findMergeBlocker(tx, {
          tenantId,
          sourceId,
          targetId,
        });
        if (blocker) throw mergeRefused(blocker);

        const pair: CustomerMergePair = {
          tenantId,
          sourceId,
          targetId,
          fieldSources,
          now: new Date(),
        };
        // Older redirects follow along. The new row comes first: write-once records may only move along it.
        await tx.customerMerge.updateMany({
          where: { tenant_id: tenantId, target_customer_id: sourceId },
          data: { target_customer_id: targetId },
        });
        await tx.customerMerge.create({
          data: {
            id: randomUUID(),
            tenant_id: tenantId,
            source_customer_id: sourceId,
            target_customer_id: targetId,
            merged_by_user_id: actorUserId,
          },
        });
        await moveCustomerRecords(tx, pair);
        await mergeCustomerConsents(tx, pair);
        const data = buildMergedCustomerData(source, target, pair.fieldSources);
        await tx.customer.deleteMany({
          where: { tenant_id: tenantId, id: sourceId },
        });
        // Not updateMany: only a single update lets the audit name the phone columns that are hidden by default.
        await tx.customer.update({
          where: { id: targetId, tenant_id: tenantId },
          data,
          omit: REVEAL_CUSTOMER_PHONES,
        });
        await this.recordAudit(tx, pair);
      },
      { timeout: MERGE_TRANSACTION_TIMEOUT_MS },
    );
    return { targetCustomerId: targetId };
  }

  /** Links the two records in the log by id; the field changes are logged by the audit extension. */
  private async recordAudit(
    tx: Prisma.TransactionClient,
    { sourceId, targetId }: CustomerMergePair,
  ) {
    await this.audit.recordTenantMutation(
      {
        entityType: 'Customer',
        entityId: targetId,
        action: AuditLogAction.UPDATE,
        source: MERGE_AUDIT_SOURCE,
        after: { merged_customer_id: sourceId },
      },
      tx,
    );
    await this.audit.recordTenantMutation(
      {
        entityType: 'Customer',
        entityId: sourceId,
        action: AuditLogAction.DELETE,
        source: MERGE_AUDIT_SOURCE,
        after: { merged_into_customer_id: targetId },
      },
      tx,
    );
  }
}
