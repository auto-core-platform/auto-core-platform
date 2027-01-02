import { describe, expect, it } from 'vitest';
import type { LegacyRole } from './operation-types.js';
import { MCP_TOOL_TABLE, OPERATION_TABLE } from './operation-table.js';
import {
  SCANNER_OPERATION_TABLE,
  SCANNER_MODULES,
  type ScannerOperation,
} from './operation-table.scanner.js';
import { isPermissionId } from './permission-catalogue.js';
import { legacyAccess } from './permission-resolver.js';
import { isScannerOperationAllowed } from './scanner-permission.js';

const ROLES: readonly LegacyRole[] = [
  'OWNER',
  'ADMIN',
  'SALES',
  'TECH',
  'DEMO',
  'ACCOUNTING',
];
const NEW_PERMISSIONS = ['stock.move', 'stock.count'];
// Added by the resolver itself, not by an operation table.
const ALLOWED_ADDITIONS = [
  ...NEW_PERMISSIONS,
  'views.shared.manage',
  'purchase.invoice.skonto_override',
  'invoice.read.all_sites',
  'vendor.bank.manage',
  'stock.cost.read',
  'stock.count.value.read',
  'finance.closing.post',
];

describe('scanner operation permissions (ADR-0044 section 2)', () => {
  it('names only catalogued permissions and known modules', () => {
    for (const [name, entry] of Object.entries(SCANNER_OPERATION_TABLE)) {
      expect(SCANNER_MODULES).toContain(entry.module);
      for (const permission of entry.operation.permissions) {
        expect([name, isPermissionId(permission)]).toEqual([name, true]);
      }
    }
  });

  it('accepting uses purchase.order.read and purchase.order.receive, never stock.receive', () => {
    const accepting = Object.entries(SCANNER_OPERATION_TABLE).filter(
      ([, entry]) => entry.module === 'ARTICLE_ACCEPTING',
    );
    expect(accepting.map(([name]) => name).sort()).toEqual([
      'FinishArticleAcceptingContainer',
      'GetArticleAcceptingContainerSummaries',
      'GetArticleAcceptingContainers',
      'InitArticleAcceptingContainer',
      'UpdateAcceptedArticleQuantity',
      'UpdateAcceptedArticleQuantityForLineItem',
    ]);
    for (const [name, entry] of accepting) {
      const expected =
        entry.access === 'read'
          ? 'purchase.order.read'
          : 'purchase.order.receive';
      expect([name, entry.operation.permissions]).toEqual([name, [expected]]);
    }
  });

  it('grants stock.move and stock.count to BACK_OFFICE only', () => {
    const holders = (permission: string) =>
      ROLES.filter((role) =>
        [...legacyAccess(role).permissions].includes(permission as never),
      );
    expect(holders('stock.move')).toEqual(['OWNER', 'ADMIN', 'SALES']);
    expect(holders('stock.count')).toEqual(['OWNER', 'ADMIN', 'SALES']);
  });

  it('adds no permission to any role beyond stock.move and stock.count', () => {
    const baseline = new Map<LegacyRole, Set<string>>(
      ROLES.map((role) => [role, new Set<string>()]),
    );
    for (const entry of [
      ...Object.values(OPERATION_TABLE),
      ...Object.values(MCP_TOOL_TABLE),
    ]) {
      if (entry.kind === 'protected') {
        for (const role of entry.legacy) {
          entry.permissions.forEach((p) => baseline.get(role)?.add(p));
        }
      }
    }
    for (const role of ROLES) {
      const extra = [...legacyAccess(role).permissions].filter(
        (permission) =>
          !baseline.get(role)?.has(permission) &&
          !ALLOWED_ADDITIONS.includes(permission),
      );
      expect([role, extra]).toEqual([role, []]);
    }
  });

  const matrix: ReadonlyArray<[ScannerOperation, LegacyRole, boolean]> = [
    ['TransferArticle', 'OWNER', true],
    ['TransferArticle', 'SALES', true],
    ['TransferArticle', 'TECH', false],
    ['TransferArticle', 'DEMO', false],
    ['TransferArticle', 'ACCOUNTING', false],
    ['GetArticles', 'SALES', true],
    ['GetArticles', 'TECH', false],
    ['UpdateInventoryAcquisitionLineItem', 'ADMIN', true],
    ['UpdateInventoryAcquisitionLineItem', 'TECH', false],
    ['UpdateAcceptedArticleQuantity', 'SALES', true],
    ['UpdateAcceptedArticleQuantity', 'TECH', false],
    ['UpdateAcceptedArticleQuantityForLineItem', 'SALES', true],
    ['UpdateAcceptedArticleQuantityForLineItem', 'TECH', false],
    ['UpdateAcceptedArticleQuantityForLineItem', 'DEMO', false],
    ['GetArticleAcceptingContainerSummaries', 'SALES', true],
    ['GetArticleAcceptingContainerSummaries', 'TECH', false],
    ['FinishArticleAcceptingContainer', 'ADMIN', true],
    ['FinishArticleAcceptingContainer', 'ACCOUNTING', false],
    ['RecordTireConditionsForDepotOrder', 'TECH', true],
    ['RecordTireConditionsForDepotOrder', 'SALES', true],
    ['RecordTireConditionsForDepotOrder', 'DEMO', false],
    ['GetDepotOrders', 'SALES', true],
    ['GetDepotOrderStorageInfo', 'ADMIN', true],
    ['GetDepotOrders', 'TECH', false],
    ['AssignStorageToDepotOrder', 'SALES', true],
    ['AssignStorageToDepotOrder', 'TECH', false],
    ['RemoveDepotOrderFromStorage', 'SALES', true],
    ['RemoveDepotOrderFromStorage', 'TECH', false],
    ['RemoveDepotOrderFromStorage', 'DEMO', false],
    ['RecordWheelSetSpecificationForDepotOrder', 'SALES', true],
    ['RecordWheelSetSpecificationForDepotOrder', 'TECH', false],
    ['GetPickingListSummaries', 'SALES', true],
    ['GetPickingListSummaries', 'ADMIN', true],
    ['GetPickingListSummaries', 'TECH', false],
    ['GetPickingListSummaries', 'DEMO', false],
    ['GetPickingLists', 'SALES', true],
    ['GetPickingLists', 'ADMIN', true],
    ['GetPickingLists', 'TECH', false],
    ['GetPickingLists', 'DEMO', false],
    ['InitPickingList', 'SALES', true],
    ['InitPickingList', 'ADMIN', true],
    ['InitPickingList', 'TECH', false],
    ['InitPickingList', 'DEMO', false],
    ['PickLineItem', 'SALES', true],
    ['PickLineItem', 'ADMIN', true],
    ['PickLineItem', 'TECH', false],
    ['PickLineItem', 'DEMO', false],
    ['FinishPickingList', 'SALES', true],
    ['FinishPickingList', 'ADMIN', true],
    ['FinishPickingList', 'TECH', false],
    ['FinishPickingList', 'DEMO', false],
  ];
  it.each(matrix)('%s for %s -> %s', (operation, role, allowed) => {
    expect(isScannerOperationAllowed(operation, legacyAccess(role))).toBe(
      allowed,
    );
  });

  it('refuses a member without a domain role', () => {
    expect(isScannerOperationAllowed('GetArticles', legacyAccess(null))).toBe(
      false,
    );
  });
});
