import { ImportEntityType } from '@prisma/client';
import type { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import type { RequestContextService } from '../common/services/request-context.service.js';
import type { DecisionLiveApplyService } from '../decision/decision-live-apply.service.js';
import type { DecisionUseCaseHooksService } from '../decision/decision-use-case-hooks.service.js';
import type { LedgerService } from '../inventory/ledger.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { CustomerImportHandler } from './customer-import.handler.js';
import {
  addColumnCountWarnings,
  addColumnWarnings,
  type ImportedFields,
} from './import-column-warnings.js';
import type { ImportApplySequenceOrderKey } from './import-apply-sequence-order.js';
import type { ImportAuditWriter } from './import-audit.writer.js';
import type { RowByRowApplyRunner } from './import-row-apply.runner.js';
import type { ImportTypeHandler } from './import-type-handler.js';
import { ImportVendorResolver } from './import-vendor.resolver.js';
import {
  CUSTOMER_TEMPLATE,
  LEGACY_INVOICE_TEMPLATE,
  LEGACY_OPEN_ITEM_TEMPLATE,
  LEGACY_SERVICE_ORDER_TEMPLATE,
  LABOR_OPERATION_TEMPLATE,
  LABOR_PACKAGE_TEMPLATE,
  LABOR_PRICE_GROUP_TEMPLATE,
  LABOR_STANDARD_TIME_TEMPLATE,
  OPEN_WORKSHOP_ORDER_TEMPLATE,
  PART_SITE_HISTORY_TEMPLATE,
  PART_SITE_MONTHLY_QUANTITY_TEMPLATE,
  PART_SITE_SETTING_TEMPLATE,
  PART_TEMPLATE,
  STOCK_OPENING_TEMPLATE,
  SUPPLIER_PRICE_LIST_TEMPLATE,
  TYRE_SET_TEMPLATE,
  VEHICLE_DUE_DATE_TEMPLATE,
  VEHICLE_NOTICE_TEMPLATE,
  VEHICLE_PARTY_TEMPLATE,
  VEHICLE_STOCK_OPENING_COST_TEMPLATE,
  VEHICLE_STOCK_OPENING_TEMPLATE,
  VEHICLE_TEMPLATE,
  VENDOR_TEMPLATE,
} from './import.templates.js';
import type { ImportTemplateDefinition } from './import.types.js';
import { LegacyOpenItemImportHandler } from './legacy-open-item-import.handler.js';
import { LaborOperationImportHandler } from './labor-operation-import.handler.js';
import { LaborPackageImportHandler } from './labor-package-import.handler.js';
import {
  LegacyInvoiceImportHandler,
  LegacyServiceOrderImportHandler,
} from './legacy-document-import.handler.js';
import { LaborPriceGroupImportHandler } from './labor-price-group-import.handler.js';
import { LaborStandardTimeImportHandler } from './labor-standard-time-import.handler.js';
import { OpenWorkshopOrderImportHandler } from './open-workshop-order-import.handler.js';
import { StockOpeningImportHandler } from './stock-opening-import.handler.js';
import {
  PartMonthlyQuantityImportHandler,
  PartSiteHistoryImportHandler,
} from './part-history-import.handler.js';
import { PartImportHandler } from './part-import.handler.js';
import { PartSiteSettingImportHandler } from './part-site-setting-import.handler.js';
import type { SupplierChunkedApplyRunner } from './supplier-price-list-apply.runner.js';
import { SupplierPriceListImportHandler } from './supplier-price-list-import.handler.js';
import { TyreSetImportHandler } from './tyre-set-import.handler.js';
import { VehicleDueDateImportHandler } from './vehicle-due-date-import.handler.js';
import { VehicleNoticeImportHandler } from './vehicle-notice-import.handler.js';
import { VehicleImportHandler } from './vehicle-import.handler.js';
import { VehiclePartyImportHandler } from './vehicle-party-import.handler.js';
import {
  VehicleStockOpeningCostImportHandler,
  VehicleStockOpeningImportHandler,
} from './vehicle-stock-opening.handler.js';
import { VendorImportHandler } from './vendor-import.handler.js';

export type ImportHandlerDeps = {
  prisma: PrismaService;
  audit: ImportAuditWriter;
  rowRunner: RowByRowApplyRunner;
  supplierRunner: SupplierChunkedApplyRunner;
  decisionHooks: DecisionUseCaseHooksService;
  decisionLive: DecisionLiveApplyService;
  requestContext: RequestContextService;
  ledger: LedgerService;
  dashboardRealtime: DashboardRealtimeService;
};

type ImportEntityTypeRegistration = {
  template: ImportTemplateDefinition;
  /** Order of the set-based apply_seq fill; must match the handler's synchronous apply order. */
  applyOrder: ImportApplySequenceOrderKey;
  /** Offered in the settings import wizard; otherwise API-only. */
  wizard: boolean;
  /** Files with more rows run in the background, below the byte limit too. */
  syncMaxRows?: number;
  createHandler: (deps: ImportHandlerDeps) => ImportTypeHandler;
};

/** Small rows: a file far below the byte limit can hold 100,000 of them. */
const PART_HISTORY_SYNC_MAX_ROWS = 20_000;

/** The only list of import entity types that have a CSV handler. */
export const IMPORT_ENTITY_TYPE_REGISTRY = {
  [ImportEntityType.CUSTOMER]: {
    template: CUSTOMER_TEMPLATE,
    applyOrder: 'row_no',
    wizard: true,
    createHandler: (deps) =>
      new CustomerImportHandler(
        deps.prisma,
        deps.audit,
        deps.rowRunner,
        deps.decisionHooks,
        deps.decisionLive,
        deps.requestContext,
      ),
  },
  [ImportEntityType.VEHICLE]: {
    template: VEHICLE_TEMPLATE,
    applyOrder: 'row_no',
    wizard: true,
    createHandler: (deps) =>
      new VehicleImportHandler(deps.prisma, deps.audit, deps.rowRunner),
  },
  [ImportEntityType.SUPPLIER_PRICE_LIST]: {
    template: SUPPLIER_PRICE_LIST_TEMPLATE,
    applyOrder: 'row_no',
    wizard: true,
    createHandler: (deps) =>
      new SupplierPriceListImportHandler(
        deps.prisma,
        new ImportVendorResolver(deps.prisma),
        deps.supplierRunner,
      ),
  },
  [ImportEntityType.LABOR_OPERATION]: {
    template: LABOR_OPERATION_TEMPLATE,
    applyOrder: 'row_no',
    wizard: true,
    createHandler: (deps) =>
      new LaborOperationImportHandler(deps.prisma, deps.audit, deps.rowRunner),
  },
  [ImportEntityType.LABOR_PRICE_GROUP]: {
    template: LABOR_PRICE_GROUP_TEMPLATE,
    applyOrder: 'row_no',
    wizard: false,
    createHandler: (deps) =>
      new LaborPriceGroupImportHandler(deps.prisma, deps.audit, deps.rowRunner),
  },
  [ImportEntityType.LABOR_PACKAGE]: {
    template: LABOR_PACKAGE_TEMPLATE,
    applyOrder: 'row_no',
    wizard: false,
    createHandler: (deps) =>
      new LaborPackageImportHandler(deps.prisma, deps.audit, deps.rowRunner),
  },
  [ImportEntityType.LEGACY_INVOICE]: {
    template: LEGACY_INVOICE_TEMPLATE,
    applyOrder: 'row_no',
    wizard: false,
    createHandler: (deps) =>
      new LegacyInvoiceImportHandler(deps.prisma, deps.audit, deps.rowRunner),
  },
  [ImportEntityType.LEGACY_SERVICE_ORDER]: {
    template: LEGACY_SERVICE_ORDER_TEMPLATE,
    applyOrder: 'row_no',
    wizard: false,
    createHandler: (deps) =>
      new LegacyServiceOrderImportHandler(
        deps.prisma,
        deps.audit,
        deps.rowRunner,
      ),
  },
  [ImportEntityType.LABOR_STANDARD_TIME]: {
    template: LABOR_STANDARD_TIME_TEMPLATE,
    applyOrder: 'row_no',
    wizard: false,
    createHandler: (deps) =>
      new LaborStandardTimeImportHandler(
        deps.prisma,
        deps.audit,
        deps.rowRunner,
      ),
  },
  [ImportEntityType.VEHICLE_PARTY]: {
    template: VEHICLE_PARTY_TEMPLATE,
    applyOrder: 'updates_first',
    wizard: false,
    createHandler: (deps) =>
      new VehiclePartyImportHandler(deps.prisma, deps.audit, deps.rowRunner),
  },
  [ImportEntityType.VEHICLE_DUE_DATE]: {
    template: VEHICLE_DUE_DATE_TEMPLATE,
    applyOrder: 'row_no',
    wizard: false,
    createHandler: (deps) =>
      new VehicleDueDateImportHandler(deps.prisma, deps.audit, deps.rowRunner),
  },
  [ImportEntityType.VEHICLE_NOTICE]: {
    template: VEHICLE_NOTICE_TEMPLATE,
    applyOrder: 'row_no',
    wizard: false,
    createHandler: (deps) =>
      new VehicleNoticeImportHandler(deps.prisma, deps.audit, deps.rowRunner),
  },
  [ImportEntityType.OPEN_WORKSHOP_ORDER]: {
    template: OPEN_WORKSHOP_ORDER_TEMPLATE,
    applyOrder: 'row_no',
    wizard: false,
    createHandler: (deps) =>
      new OpenWorkshopOrderImportHandler(
        deps.prisma,
        deps.audit,
        deps.rowRunner,
      ),
  },
  [ImportEntityType.VENDOR]: {
    template: VENDOR_TEMPLATE,
    applyOrder: 'row_no',
    wizard: true,
    createHandler: (deps) =>
      new VendorImportHandler(deps.prisma, deps.audit, deps.rowRunner),
  },
  [ImportEntityType.PART]: {
    template: PART_TEMPLATE,
    applyOrder: 'row_no',
    wizard: true,
    createHandler: (deps) =>
      new PartImportHandler(deps.prisma, deps.audit, deps.rowRunner),
  },
  [ImportEntityType.PART_SITE_SETTING]: {
    template: PART_SITE_SETTING_TEMPLATE,
    applyOrder: 'row_no',
    wizard: true,
    createHandler: (deps) =>
      new PartSiteSettingImportHandler(deps.prisma, deps.audit, deps.rowRunner),
  },
  [ImportEntityType.PART_SITE_HISTORY]: {
    template: PART_SITE_HISTORY_TEMPLATE,
    applyOrder: 'row_no',
    wizard: true,
    syncMaxRows: PART_HISTORY_SYNC_MAX_ROWS,
    createHandler: (deps) =>
      new PartSiteHistoryImportHandler(deps.prisma, deps.audit, deps.rowRunner),
  },
  [ImportEntityType.PART_SITE_MONTHLY_QUANTITY]: {
    template: PART_SITE_MONTHLY_QUANTITY_TEMPLATE,
    applyOrder: 'row_no',
    wizard: true,
    syncMaxRows: PART_HISTORY_SYNC_MAX_ROWS,
    createHandler: (deps) =>
      new PartMonthlyQuantityImportHandler(
        deps.prisma,
        deps.audit,
        deps.rowRunner,
      ),
  },
  [ImportEntityType.STOCK_OPENING_BALANCE]: {
    template: STOCK_OPENING_TEMPLATE,
    applyOrder: 'row_no',
    wizard: false,
    createHandler: (deps) =>
      new StockOpeningImportHandler(
        deps.prisma,
        deps.audit,
        deps.rowRunner,
        deps.ledger,
      ),
  },
  [ImportEntityType.VEHICLE_STOCK_OPENING]: {
    template: VEHICLE_STOCK_OPENING_TEMPLATE,
    applyOrder: 'row_no',
    wizard: true,
    createHandler: (deps) =>
      new VehicleStockOpeningImportHandler(
        deps.prisma,
        deps.audit,
        deps.rowRunner,
      ),
  },
  [ImportEntityType.VEHICLE_STOCK_OPENING_COST]: {
    template: VEHICLE_STOCK_OPENING_COST_TEMPLATE,
    applyOrder: 'row_no',
    wizard: true,
    createHandler: (deps) =>
      new VehicleStockOpeningCostImportHandler(
        deps.prisma,
        deps.audit,
        deps.rowRunner,
      ),
  },
  [ImportEntityType.TYRE_SET]: {
    template: TYRE_SET_TEMPLATE,
    applyOrder: 'row_no',
    wizard: true,
    createHandler: (deps) =>
      new TyreSetImportHandler(deps.prisma, deps.audit, deps.rowRunner),
  },
  [ImportEntityType.LEGACY_OPEN_ITEM]: {
    template: LEGACY_OPEN_ITEM_TEMPLATE,
    applyOrder: 'row_no',
    wizard: true,
    createHandler: (deps) =>
      new LegacyOpenItemImportHandler(
        deps.prisma,
        deps.audit,
        deps.rowRunner,
        deps.dashboardRealtime,
      ),
  },
} satisfies Partial<Record<ImportEntityType, ImportEntityTypeRegistration>>;

export type ImplementedImportEntityType =
  keyof typeof IMPORT_ENTITY_TYPE_REGISTRY;

export const IMPLEMENTED_IMPORT_ENTITY_TYPES = Object.keys(
  IMPORT_ENTITY_TYPE_REGISTRY,
) as ImplementedImportEntityType[];

export type ImportEntityTypeSummary = {
  entity_type: ImplementedImportEntityType;
  wizard: boolean;
  required_fields: string[];
};

/** Every dry run, of any type, warns about columns it does not import and about uneven lines. */
function warnAboutColumns(
  handler: ImportTypeHandler,
  imported: ImportedFields,
): ImportTypeHandler {
  const planDryRun = handler.planDryRun.bind(handler);
  handler.planDryRun = async (input, parsed) => {
    const rows = await planDryRun(input, parsed);
    return addColumnCountWarnings(
      input,
      parsed,
      addColumnWarnings(imported, input, parsed, rows),
    );
  };
  return handler;
}

export function createImportHandlers(
  deps: ImportHandlerDeps,
): Record<ImplementedImportEntityType, ImportTypeHandler> {
  const handlers = {} as Record<ImplementedImportEntityType, ImportTypeHandler>;
  for (const entityType of IMPLEMENTED_IMPORT_ENTITY_TYPES) {
    const { createHandler, template } = IMPORT_ENTITY_TYPE_REGISTRY[entityType];
    handlers[entityType] = warnAboutColumns(createHandler(deps), {
      entityType,
      templateKeys: template.fields.map((field) => field.key),
    });
  }
  return handlers;
}

export function getImportTemplate(
  entityType: ImplementedImportEntityType,
): ImportTemplateDefinition {
  return IMPORT_ENTITY_TYPE_REGISTRY[entityType].template;
}

/** Rows a type still handles in the upload request; undefined means no row limit. */
export function importSyncMaxRows(
  entityType: ImplementedImportEntityType,
): number | undefined {
  const registration: ImportEntityTypeRegistration =
    IMPORT_ENTITY_TYPE_REGISTRY[entityType];
  return registration.syncMaxRows;
}

export function listImportEntityTypes(): ImportEntityTypeSummary[] {
  return IMPLEMENTED_IMPORT_ENTITY_TYPES.map((entityType) => {
    const { template, wizard } = IMPORT_ENTITY_TYPE_REGISTRY[entityType];
    return {
      entity_type: entityType,
      wizard,
      required_fields: template.fields
        .filter((field) => field.required)
        .map((field) => field.key),
    };
  });
}
