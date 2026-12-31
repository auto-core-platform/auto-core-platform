import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { auditRawQuery } from './audit-raw-query.mjs';

// Existing raw access is frozen by file, enclosing function, method and count.
// A new site needs a reviewed entry and a rationale in the raw SQL runbook.
// Repeating a site here records two distinct statements in the same function.
const approvedRawSql: Record<string, string[]> = {
  'cash-register/austria/at-register-lock.ts': [
    'tryLockRegister:$queryRaw',
    'tryLockRegister:queryRaw',
  ],
  'credit-notes/credit-notes.service.ts': ['lockOriginalInvoice:$queryRaw'],
  'customer-consent/customer-consent.service.ts': [
    'lockCommunicationState:$queryRaw',
  ],
  'customer/customer-propose-pending.ts': [
    'lockCustomerProposalIdempotency:$executeRaw',
  ],
  'domain-event-store/domain-event-store.service.ts': [
    'appendInTx:boundExecuteRaw',
    'boundExecuteRaw:$executeRaw',
  ],
  'domain-event-store/domain-event-visibility.ts': [
    'queryVisibleDomainEvents:query',
  ],
  'e-invoice/inbound/supplier-e-invoice-check.service.ts': [
    'lockInvoiceReference:$executeRaw',
    'lockInvoiceReference:executeRaw',
  ],
  'finance/fiscal-lock.helpers.ts': ['lockFinanceSettings:$queryRaw'],
  'hr/hr-attendance-lock.ts': [
    'lockAttendanceOfEvent:$executeRaw',
    'lockAttendanceOfEvent:executeRaw',
    'lockEmployeeAttendance:$executeRaw',
    'lockEmployeeAttendance:executeRaw',
  ],
  'import/import-apply-sequence-fill.ts': [
    'fillImportJobApplySequences:$executeRaw',
    'fillImportJobApplySequences:$executeRaw',
  ],
  'import/import-undo.helpers.ts': [
    'findUndoableJobIdsRaw:$queryRaw',
    'findUndoableJobIdsRaw:$queryRaw',
  ],
  'inspection-catalog/inspection-catalog-activation-lock.ts': [
    'acquireCatalogueActivationLock:$executeRaw',
    'acquireCatalogueActivationLock:executeRaw',
  ],
  'integrations/autoscan/scanner-write.service.ts': [
    'lockTarget:$executeRaw',
    'lockTarget:executeRaw',
  ],
  'inventory-count/inventory-count-overlap.ts': [
    'lockSiteCounts:$executeRaw',
    'lockSiteCounts:executeRaw',
  ],
  'inventory-count/inventory-count-posting.service.ts': [
    'lockStockRowsInOrder:$queryRaw',
    'lockStockRowsInOrder:queryRaw',
  ],
  'inventory/atp.service.ts': [
    'deductOnHandForSale:$executeRaw',
    'releaseOnHand:$executeRaw',
    'reserveOnHand:$executeRaw',
  ],
  'inventory/catalog-item-numbers.ts': [
    'lockTenantItemNumbers:$executeRaw',
    'lockTenantItemNumbers:executeRaw',
  ],
  'inventory/delivery-note-duplicate.ts': [
    'lockDeliveryNote:$executeRaw',
    'lockDeliveryNote:executeRaw',
  ],
  'inventory/guarded-price-operation-locks.ts': [
    'acquireGuardedPriceAdvisoryLock:boundExecuteRaw',
    'acquireGuardedPriceAdvisoryLock:executeRaw',
    'boundExecuteRaw:$executeRaw',
    'boundQueryRaw:$queryRaw',
    'selectAndLockStaleAcceptedPriceOperations:boundQueryRaw',
    'setGuardedPriceTxALockTimeout:boundExecuteRaw',
    'setGuardedPriceTxELockTimeout:boundExecuteRaw',
  ],
  'inventory/inventory-valuation.service.ts': [
    'acquireValuationExclusiveLock:$executeRaw',
    'acquireValuationExclusiveLock:executeRaw',
    'acquireValuationSharedLock:$executeRaw',
    'acquireValuationSharedLock:executeRaw',
    'lockValuationRows:$queryRaw',
    'lockValuationRows:queryRaw',
    'prepareAndLockBatch:$executeRaw',
    'prepareAndLockBatch:executeRaw',
  ],
  'inventory/location-deletion.helpers.ts': [
    'lockActiveSiteForLocationWrites:$queryRaw',
  ],
  'inventory/stock-move.service.ts': [
    'lockStockRowsSorted:$queryRaw',
    'lockStockRowsSorted:queryRaw',
  ],
  'invoices/invoice-creation.helpers.ts': [
    'loadAndLockWorkshopOrderForInvoice:$queryRaw',
  ],
  'invoices/invoice-ownership.resolver.ts': [
    'lockInvoiceSource:$queryRaw',
    'lockInvoiceSource:$queryRaw',
    'lockInvoiceSource:$queryRaw',
  ],
  'invoices/invoice-snapshot-commit.service.ts': [
    'lockInvoiceRowForUpdate:$queryRaw',
  ],
  'invoices/invoice-snapshot-v2.helpers.ts': ['resolveBrandLogo:$queryRaw'],
  'mechanic/mechanic-task-transitions.ts': ['completeLaborAndTask:$queryRaw'],
  'parts-requisition/parts-requisition-lifecycle.locking.ts': [
    'lockRequisitionLine:$queryRaw',
    'lockRequisitionReservations:$queryRaw',
    'lockRequisitionRows:$queryRaw',
    'lockRequisitionStock:$queryRaw',
    'lockRequisitionTask:$queryRaw',
  ],
  'permissions/authorization-lock.ts': [
    'acquireTenantAuthorizationLock:$executeRaw',
    'acquireTenantAuthorizationLock:executeRaw',
  ],
  'prisma/fixtures/clean-db.ts': ['getExistingTables:$queryRaw'],
  'prisma/fixtures/legacy-migration-purge-flag.ts': [
    'enableLegacyMigrationPurgeFlag:$executeRaw',
    'enableLegacyMigrationPurgeFlag:executeRaw',
  ],
  'prisma/system-prisma.types.ts': [
    'createSystemPrismaTransactionClient:$executeRaw',
  ],
  'purchase/purchase-invoice.helpers.ts': [
    'lockVendorBillNumbers:$executeRaw',
    'lockVendorBillNumbers:executeRaw',
  ],
  'purchase/purchase-lock.helpers.ts': ['lockTenantRows:$queryRaw'],
  'purchase/purchase-order-create-savepoint.ts': [
    'postgresRunInSavepoint:$executeRawUnsafe',
    'postgresRunInSavepoint:executeRawUnsafe',
    'postgresRunInSavepoint:executeRawUnsafe',
  ],
  'sales/delivery/sales-delivery-lock.ts': ['lockSalesDelivery:$queryRaw'],
  'sales/helpers/invoice-inventory.helpers.ts': ['lockSaleStockRows:$queryRaw'],
  'scheduler/cron-job-advisory-lock.ts': [
    'releaseCronJobAdvisoryLockOnClient:query',
    'tryAcquireCronJobAdvisoryLockOnClient:query',
  ],
  'settlement/settlement.service.ts': ['lockFiscalRegister:$queryRaw'],
  'site/document-retarget.helpers.ts': ['lockSites:$queryRaw'],
  'site/site-default-mark.ts': [
    'claimsDefaultSite:$executeRaw',
    'claimsDefaultSite:executeRaw',
  ],
  'stock-transfer/stock-transfer-line-validation.helpers.ts': [
    'lockStockRows:$queryRaw',
  ],
  'stock-transfer/stock-transfer-site-lock.service.ts': ['lockSites:$queryRaw'],
  'vehicle-stock/vehicle-stock-move.service.ts': [
    'lockVehicle:$queryRaw',
    'lockVehicleSales:$queryRaw',
  ],
  'vehicle/listing-export/autoscout24-dms/autoscout24-dms-sync-lock.ts': [
    'lockVehicleListingChannelDmsSyncRow:$queryRaw',
  ],
  'warranty-claim/warranty-claim.service.ts': [
    'lockClaimRow:$queryRaw',
    'lockLineItems:$queryRaw',
  ],
  'workshop/workshop-bring-limit.ts': [
    'lockBringQuarter:$executeRaw',
    'lockBringQuarter:executeRaw',
  ],
  'workshop/workshop-catalog-line.service.ts': ['lockEditableOrder:$queryRaw'],
  'workshop/workshop-check-in-lock.helpers.ts': [
    'lockWorkshopCheckInForUpdate:$queryRaw',
    'lockWorkshopOrderForUpdate:$queryRaw',
  ],
  'workshop/workshop-check-in-orphan-upload-cleanup.ts': [
    'lockOrphanMediaRow:$queryRaw',
  ],
  'workshop/workshop-order-completion-lock.ts': [
    'lockOrderForTaskCompletion:$executeRaw',
    'lockOrderForTaskCompletion:executeRaw',
  ],
  'workshop/workshop-pick-parts.service.ts': ['lockEntityRows:$queryRaw'],
  'workshop/workshop-register-lock.ts': [
    'lockRegisterIntake:$executeRaw',
    'lockRegisterIntake:executeRaw',
  ],
  'workshop/workshop-task.helpers.ts': [
    'lockWorkshopRows:$queryRaw',
    'lockWorkshopRows:$queryRaw',
  ],
};

const rawMethod = /^\$(?:query|execute)Raw(?:Unsafe|Typed)?$/;
const boundMethod = /^(?:bound)?(?:query|execute)Raw(?:Unsafe)?$/i;

function accessedName(node: ts.Node): string {
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  return ts.isElementAccessExpression(node) &&
    ts.isStringLiteralLike(node.argumentExpression)
    ? node.argumentExpression.text
    : '';
}

// `pool.query(...)` and `pool.query.bind(pool)` on a pg pool or client bypass Prisma.
// `ctx.query(ctx.args)` is the continuation of a Prisma extension, not a statement.
function isDriverQuery(node: ts.CallExpression, source: ts.SourceFile) {
  let target: ts.Expression = node.expression;
  if (
    accessedName(target) === 'bind' &&
    ts.isPropertyAccessExpression(target)
  ) {
    target = target.expression;
  }
  return (
    accessedName(target) === 'query' &&
    node.getText(source) !== 'ctx.query(ctx.args)'
  );
}

// Match access to Prisma's raw API, including references saved for later use.
// Also count individual statements through the repository's bound helpers.
function rawSqlSites(file: string, text: string): string[] {
  if (!/(query|execute)Raw|\bquery\b/i.test(text)) return [];
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest);
  const sites: string[] = [];
  function visit(node: ts.Node, owner: string): void {
    if (ts.isTypeNode(node)) return;
    if (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) {
      owner = node.name?.getText(source) ?? owner;
    }
    const key = ts.isBindingElement(node)
      ? (node.propertyName ?? node.name).getText(source).replace(/['"]/g, '')
      : accessedName(node);
    if (rawMethod.test(key)) sites.push(owner + ':' + key);
    if (ts.isCallExpression(node) && isDriverQuery(node, source)) {
      sites.push(owner + ':query');
    }
    const callee = ts.isTaggedTemplateExpression(node)
      ? node.tag
      : ts.isCallExpression(node)
        ? node.expression
        : undefined;
    if (callee && ts.isIdentifier(callee) && boundMethod.test(callee.text)) {
      sites.push(owner + ':' + callee.text);
    }
    ts.forEachChild(node, (child) => visit(child, owner));
  }
  visit(source, 'module');
  return sites.sort();
}

describe('Tenant Isolation Raw SQL Audit', () => {
  const srcDir = fileURLToPath(new URL('..', import.meta.url));
  const coreApiRoot = fileURLToPath(new URL('../..', import.meta.url));
  const schemaPath = path.resolve(coreApiRoot, 'prisma/schema.prisma');

  function getTenantScopedTables(): Set<string> {
    const schemaContent = fs.readFileSync(schemaPath, 'utf-8');
    const modelBlocks = schemaContent.split('model ');
    const tenantTables = new Set<string>();

    for (let i = 1; i < modelBlocks.length; i++) {
      const block = modelBlocks[i];
      const modelName = block.split(/\s+/)[0];
      if (block.includes('tenant_id') || block.includes('tenantId')) {
        const mapMatch = block.match(/@@map\("([^"]+)"\)/);
        const tableName = mapMatch ? mapMatch[1] : modelName;
        tenantTables.add(tableName.toLowerCase());
      }
    }
    return tenantTables;
  }

  function getSourceFiles(dir: string, includeFixtures = false): string[] {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    const files: string[] = [];
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        files.push(...getSourceFiles(fullPath, includeFixtures));
      } else if (
        entry.isFile() &&
        fullPath.endsWith('.ts') &&
        !fullPath.endsWith('.spec.ts') &&
        !fullPath.endsWith('.e2e-spec.ts') &&
        !fullPath.endsWith('.test.ts') &&
        (includeFixtures || !fullPath.includes('fixtures')) &&
        !fullPath.includes('spec.support.ts')
      ) {
        files.push(fullPath);
      }
    }
    return files;
  }

  it('matches the reviewed raw SQL sites, including bracket access and bound statements', () => {
    const actual: Record<string, string[]> = {};
    for (const file of getSourceFiles(srcDir, true)) {
      const relative = path.relative(srcDir, file).split(path.sep).join('/');
      const sites = rawSqlSites(relative, fs.readFileSync(file, 'utf8'));
      if (sites.length) actual[relative] = sites;
    }
    expect(actual).toEqual(approvedRawSql);
  });

  it('counts added statements in an approved function and ignores comments and type references', () => {
    const example = [
      "type Client = Pick<PrismaClient, '$queryRaw'>;",
      '// tx.$queryRaw',
      'function run(tx: Client) {',
      '  tx.$queryRaw`SELECT 1`;',
      '  tx.$queryRaw`SELECT 2`;',
      "  const executeRaw = tx['$executeRaw'].bind(tx);",
      '  executeRaw`SELECT 3`;',
      '  tx.$queryRawUnsafe(sql);',
      '  const { $executeRawUnsafe: runSql } = tx;',
      '}',
      'async function runDriver(client: PoolClient) {',
      "  await this.prisma.pool.query('SELECT 4');",
      "  await client['query']<Row>(sql, values);",
      '  const send = client.query.bind(client);',
      '  return ctx.query(ctx.args) ?? request.query.page;',
      '}',
    ].join('\n');
    expect(rawSqlSites('example.ts', example)).toEqual([
      'run:$executeRaw',
      'run:$executeRawUnsafe',
      'run:$queryRaw',
      'run:$queryRaw',
      'run:$queryRawUnsafe',
      'run:executeRaw',
      'runDriver:query',
      'runDriver:query',
      'runDriver:query',
    ]);
  });

  it('every raw query in application code on a tenant-scoped table includes tenant_id', () => {
    const tenantTables = getTenantScopedTables();
    expect(tenantTables.size).toBeGreaterThan(50);

    const files = getSourceFiles(srcDir);
    expect(files.length).toBeGreaterThan(100);

    const violations: Array<{
      file: string;
      line: number;
      tables: string[];
      query: string;
    }> = [];

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf-8');
      if (!content.includes('$queryRaw') && !content.includes('$executeRaw')) {
        continue;
      }

      const lines = content.split('\n');
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (line.includes('$queryRaw') || line.includes('$executeRaw')) {
          const queryBlock = lines
            .slice(i, Math.min(i + 25, lines.length))
            .join('\n');
          const result = auditRawQuery(queryBlock, tenantTables);

          if (!result.isValid) {
            violations.push({
              file: path.relative(coreApiRoot, file),
              line: i + 1,
              tables: result.referencedTables,
              query: queryBlock.slice(0, 200),
            });
          }
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it('adversarial check: raw query on tenant table without tenant_id is rejected by audit', () => {
    const tenantTables = new Set(['workshop_orders', 'invoices', 'vehicles']);

    const validQuery = `
      SELECT id, status FROM workshop_orders
      WHERE id = $1 AND tenant_id = $2
      FOR UPDATE
    `;
    const validResult = auditRawQuery(validQuery, tenantTables);
    expect(validResult.isValid).toBe(true);
    expect(validResult.referencedTables).toEqual(['workshop_orders']);

    const adversarialQuery = `
      SELECT id, status FROM workshop_orders
      WHERE id = $1
      FOR UPDATE
    `;
    const adversarialResult = auditRawQuery(adversarialQuery, tenantTables);
    expect(adversarialResult.isValid).toBe(false);
    expect(adversarialResult.referencedTables).toEqual(['workshop_orders']);
  });

  it('adversarial check: raw query with quoted identifiers without tenant_id is rejected by audit', () => {
    const tenantTables = new Set(['sites', 'customers', 'vehicles']);

    const validQuoted = `
      SELECT id FROM "sites"
      WHERE id = $1 AND tenant_id = $2
      FOR UPDATE
    `;
    const validResult = auditRawQuery(validQuoted, tenantTables);
    expect(validResult.isValid).toBe(true);
    expect(validResult.referencedTables).toEqual(['sites']);

    const adversarialQuoted = `
      SELECT id FROM "customers"
      WHERE id = $1
    `;
    const adversarialResult = auditRawQuery(adversarialQuoted, tenantTables);
    expect(adversarialResult.isValid).toBe(false);
    expect(adversarialResult.referencedTables).toEqual(['customers']);

    const updateQuoted = `
      UPDATE "vehicles" SET status = 'SOLD' WHERE id = $1
    `;
    const updateResult = auditRawQuery(updateQuoted, tenantTables);
    expect(updateResult.isValid).toBe(false);
    expect(updateResult.referencedTables).toEqual(['vehicles']);
  });
});
