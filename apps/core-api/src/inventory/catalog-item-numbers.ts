import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { lockSingleTenantTableRow } from '../purchase/purchase-lock.helpers.js';

export const CATALOG_ITEM_EAN_MAX_LENGTH = 64;
export const CATALOG_ITEM_OEM_NUMBER_MAX_LENGTH = 64;
export const CATALOG_ITEM_OEM_NUMBERS_MAX = 50;

/** EAN, OE numbers and successor as sent by a create or edit; `undefined` means "not sent". */
export type ItemNumbersInput = {
  ean?: string | null;
  oem_numbers?: string[] | null;
  superseded_by_id?: string | null;
};

/** The same in stored form: blank EAN and empty list become null. */
export type ItemNumbers = {
  ean?: string | null;
  oem_numbers?: string[] | null;
  superseded_by_id?: string | null;
};

export function normalizeItemNumbers(input: ItemNumbersInput): ItemNumbers {
  const numbers: ItemNumbers = {};
  if (input.ean !== undefined) numbers.ean = input.ean?.trim() || null;
  if (input.oem_numbers !== undefined) {
    const list = (input.oem_numbers ?? []).map((value) => value.trim());
    const unique = [...new Set(list.filter(Boolean))];
    numbers.oem_numbers = unique.length ? unique : null;
  }
  if (input.superseded_by_id !== undefined) {
    numbers.superseded_by_id = input.superseded_by_id || null;
  }
  return numbers;
}

/** Stored `oem_numbers` JSON as a list of strings. */
export function toOemNumberList(value: Prisma.JsonValue | undefined): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : [];
}

/** Prisma write data; only the fields that were sent. */
export function itemNumbersData(numbers: ItemNumbers) {
  const { ean, oem_numbers: oemNumbers, superseded_by_id } = numbers;
  return {
    ...(ean === undefined ? {} : { ean }),
    ...(oemNumbers === undefined
      ? {}
      : { oem_numbers: oemNumbers ?? Prisma.DbNull }),
    ...(superseded_by_id === undefined ? {} : { superseded_by_id }),
  };
}

/** True when the write needs the checks below, and therefore a transaction. */
export function needsItemNumberChecks(numbers: ItemNumbers): boolean {
  return Boolean(numbers.ean || numbers.superseded_by_id);
}

/**
 * Refuses a second article with the same EAN and a successor that is unknown or leads back to the article.
 * Serialised per tenant, so two concurrent saves cannot both pass. `itemId` is null for a new article,
 * which nothing can lead back to. Only changed values are to be passed.
 */
export async function assertItemNumbersAllowed(
  tx: Prisma.TransactionClient,
  tenantId: string,
  itemId: string | null,
  numbers: ItemNumbers,
): Promise<void> {
  if (!needsItemNumberChecks(numbers)) return;
  await lockTenantItemNumbers(tx, tenantId);
  if (numbers.ean) await assertEanFree(tx, tenantId, itemId, numbers.ean);
  if (numbers.superseded_by_id) {
    await assertSuccessorAllowed(
      tx,
      tenantId,
      itemId,
      numbers.superseded_by_id,
    );
  }
}

/** Transaction-scoped advisory lock; reads no data (same form as `lockSiteCounts`). */
async function lockTenantItemNumbers(
  tx: Prisma.TransactionClient,
  tenantId: string,
): Promise<void> {
  const executeRaw = tx['$executeRaw'].bind(tx) as (
    query: TemplateStringsArray,
    ...values: unknown[]
  ) => Promise<unknown>;
  const key = `catalog_item_numbers:${tenantId}`;
  await executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}::text, 0))`;
}

async function assertEanFree(
  tx: Prisma.TransactionClient,
  tenantId: string,
  itemId: string | null,
  ean: string,
): Promise<void> {
  const holder = await tx.catalogItem.findFirst({
    where: {
      tenant_id: tenantId,
      ean,
      ...(itemId ? { id: { not: itemId } } : {}),
    },
    select: { id: true, sku: true },
    orderBy: { sku: 'asc' },
  });
  if (holder) {
    throw new ConflictException({
      code: 'INVENTORY_ITEM_EAN_EXISTS',
      message: `EAN ${ean} already belongs to ${holder.sku}.`,
      ean,
      sku: holder.sku,
      itemId: holder.id,
    });
  }
}

async function assertSuccessorAllowed(
  tx: Prisma.TransactionClient,
  tenantId: string,
  itemId: string | null,
  successorId: string,
): Promise<void> {
  // Same row locks as remembering a replacement on a purchase order, so both cannot close a circle together.
  if (itemId) await lockArticles(tx, tenantId, [itemId, successorId]);
  const successor = await readSuccessorLink(tx, tenantId, successorId);
  if (!successor) {
    throw new BadRequestException({
      code: 'INVENTORY_ITEM_SUCCESSOR_NOT_FOUND',
      message: 'The successor article does not exist.',
    });
  }
  if (itemId && (await leadsTo(tx, tenantId, successorId, itemId))) {
    throw new BadRequestException({
      code: 'INVENTORY_ITEM_SUCCESSOR_CYCLE',
      message: 'The successor leads back to this article.',
    });
  }
}

async function lockArticles(
  tx: Prisma.TransactionClient,
  tenantId: string,
  ids: string[],
): Promise<void> {
  for (const id of ids.sort()) {
    await lockSingleTenantTableRow(tx, 'catalog_items', tenantId, id);
  }
}

function readSuccessorLink(
  tx: Prisma.TransactionClient,
  tenantId: string,
  id: string,
): Promise<{ superseded_by_id: string | null } | null> {
  return tx.catalogItem.findFirst({
    where: { id, tenant_id: tenantId },
    select: { superseded_by_id: true },
  });
}

/** Whether the successor chain from `startId` reaches `targetId`; ends on a circle already stored. */
async function leadsTo(
  tx: Prisma.TransactionClient,
  tenantId: string,
  startId: string,
  targetId: string,
): Promise<boolean> {
  const seen = new Set<string>();
  let nextId: string | null = startId;
  while (nextId && !seen.has(nextId)) {
    if (nextId === targetId) return true;
    seen.add(nextId);
    const link: { superseded_by_id: string | null } | null =
      await readSuccessorLink(tx, tenantId, nextId);
    nextId = link?.superseded_by_id ?? null;
  }
  return false;
}
