import { BadRequestException, ConflictException } from '@nestjs/common';
import { AuditLogAction, CustomFieldEntity, type Prisma } from '@prisma/client';
import type { AuditService } from '../audit/audit.service.js';
import { conflictingCustomFieldKeys } from '../custom-fields/custom-field-expected.js';
import type { CustomFieldsService } from '../custom-fields/custom-fields.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { UpdateWorkshopOrderDto } from './dto/update-workshop-order.dto.js';
import { assertOrderEditable } from './workshop-order.helpers.js';
import { WORKSHOP_ORDER_FIELD_STALE_CODE } from './workshop-order-field-conflict.helpers.js';

export const WORKSHOP_ORDER_CUSTOM_FIELDS_SEPARATE_CODE =
  'WORKSHOP_ORDER_CUSTOM_FIELDS_SEPARATE';

export type OrderCustomFields = Pick<
  CustomFieldsService,
  | 'prepareEntityCustomFieldsWrite'
  | 'prepareEntityCustomFieldsWriteInTx'
  | 'loadVisibilityDefs'
  | 'projectVisibleCustomFieldsWithDefs'
>;

export function requireOrderCustomFields(
  customFields: OrderCustomFields | undefined,
): OrderCustomFields {
  if (!customFields) throw new Error('CustomFieldsService is not available');
  return customFields;
}

/**
 * The values an answer may show, of an order the caller already read within its site: active fields only,
 * nothing while custom fields are switched off. Order rows never carry the column themselves.
 */
export async function loadOrderCustomFields(
  prisma: PrismaService,
  customFields: OrderCustomFields | undefined,
  tenantId: string,
  orderId: string,
): Promise<{ custom_fields?: Record<string, string | number | boolean> }> {
  const definitions = await customFields?.loadVisibilityDefs(
    CustomFieldEntity.WORKSHOP_ORDER,
  );
  if (!customFields || !definitions) return {};
  // site-scope-exempt: the caller resolved this order within its site
  const row = await prisma.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId },
    select: { custom_fields: true },
  });
  return {
    custom_fields: customFields.projectVisibleCustomFieldsWithDefs(
      row?.custom_fields,
      definitions,
    ),
  };
}

/** Custom field values are saved with the plain order fields only, not with a move or a new schedule. */
export function customFieldsSeparateError(): BadRequestException {
  return new BadRequestException({
    code: WORKSHOP_ORDER_CUSTOM_FIELDS_SEPARATE_CODE,
    message:
      'Save custom fields in a request without schedule or intake changes.',
  });
}

/**
 * Merges the sent keys into the stored values under the row lock and rechecks the order's state there, so an
 * invoice or cancellation in between refuses the save. Returns the JSON the caller writes in the same
 * transaction.
 */
export async function mergeOrderCustomFields(params: {
  tx: Prisma.TransactionClient;
  customFields: OrderCustomFields;
  auditService?: AuditService;
  scope: { tenantId: string; siteId: string; id: string };
  incoming: Record<string, unknown>;
  expected: UpdateWorkshopOrderDto['expectedCustomFields'];
}): Promise<Prisma.InputJsonObject> {
  const { tx, customFields, auditService, scope, incoming, expected } = params;
  let changed: string[] = [];
  const merged = await customFields.prepareEntityCustomFieldsWriteInTx(
    tx,
    CustomFieldEntity.WORKSHOP_ORDER,
    scope.id,
    incoming,
    (stored, next) => {
      const conflicts = conflictingCustomFieldKeys(
        stored,
        next,
        incoming,
        expected,
      );
      if (conflicts.length > 0) {
        throw new ConflictException({
          code: WORKSHOP_ORDER_FIELD_STALE_CODE,
          message: 'The workshop order field was changed since it was loaded.',
        });
      }
      changed = Object.keys(incoming).filter(
        (key) => stored[key] !== next[key],
      );
    },
  );
  const order = await tx.workshopOrder.findFirst({
    where: { id: scope.id, tenant_id: scope.tenantId, site_id: scope.siteId },
    select: { status: true, purpose: true },
  });
  if (order) assertOrderEditable(order);
  if (changed.length > 0) {
    // The automatic audit row leaves the column out; this one names the keys, never the values.
    await auditService?.recordTenantMutation(
      {
        entityType: 'WorkshopOrder',
        entityId: scope.id,
        action: AuditLogAction.UPDATE,
        source: 'workshop_order.custom_fields',
        changedFields: changed.sort().map((key) => `custom_fields.${key}`),
      },
      tx,
    );
  }
  return merged;
}
