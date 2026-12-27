import { ImportEntityType, ImportRowAction, type Prisma } from '@prisma/client';
import { viennaIsoDay } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import { HAND_OVER_PARTY_ROLES } from '../vehicle/vehicle-party-handover.js';
import { dayToDate } from '../vehicle/vehicle-party-date.util.js';
import { activeOnDay } from '../vehicle/vehicle-party.query.js';
import {
  loadImportJobOptions,
  sliceDryRunRows,
  storeDryRunTotals,
} from './import-dry-run-slice.util.js';
import type { ParsedCsv } from './csv-parse.util.js';
import type {
  ImportApplyInput,
  ImportApplyRow,
  ImportDryRunInput,
} from './import-type-handler.js';
import type { DryRunRowResult, ImportJobTotals } from './import.types.js';
import { RowByRowImportHandler } from './row-by-row-import.handler.js';
import {
  applyOpeningCostRow,
  applyOpeningRow,
  type OpeningApplyContext,
} from './vehicle-stock-opening.apply.js';
import {
  loadCostContext,
  loadOpeningContext,
  openingCutoverDate,
} from './vehicle-stock-opening.context.js';
import { planOpeningCostRow } from './vehicle-stock-opening-cost.logic.js';
import { planOpeningRow } from './vehicle-stock-opening.logic.js';
import {
  addOpeningCostTotals,
  addOpeningTotals,
} from './vehicle-stock-opening.totals.js';

/** Shared stages of the two files of an opening stock of cars (AUT-4384). */
abstract class VehicleStockImportHandler extends RowByRowImportHandler {
  protected abstract loadPlanner(
    input: ImportDryRunInput,
    records: Record<string, string>[],
  ): Promise<
    (rowNo: number, record: Record<string, string>) => DryRunRowResult
  >;

  async planDryRun(
    input: ImportDryRunInput,
    parsed: ParsedCsv,
  ): Promise<DryRunRowResult[]> {
    const rows = sliceDryRunRows(input, parsed, this.entityType);
    return rows.plan(await this.loadPlanner(input, rows.records));
  }

  protected abstract totalsFor(
    totals: ImportJobTotals,
    rows: DryRunRowResult[],
    cutoverDate: string,
  ): ImportJobTotals;

  /** What writing the rows changes besides them, for the report. */
  protected withWriteEffects(
    _tenantId: string,
    _rows: DryRunRowResult[],
    totals: ImportJobTotals,
  ): Promise<ImportJobTotals> {
    return Promise.resolve(totals);
  }

  /** Adds number and value by kind and tax scheme to the job totals. */
  async finishCreate(input: {
    tenantId: string;
    jobId: string;
    rows: DryRunRowResult[];
    totals: ImportJobTotals;
  }): Promise<ImportJobTotals> {
    const options = await loadImportJobOptions<{ cutover_date?: string }>(
      this.prisma,
      input.tenantId,
      input.jobId,
    );
    const cutoverDate = openingCutoverDate({
      tenantId: input.tenantId,
      sourceSystem: '',
      mapping: {},
      options,
    });
    const totals = await this.withWriteEffects(
      input.tenantId,
      input.rows,
      this.totalsFor(input.totals, input.rows, cutoverDate),
    );
    await storeDryRunTotals(this.prisma, input.tenantId, input.jobId, totals);
    return totals;
  }

  protected context(input: ImportApplyInput): OpeningApplyContext {
    return {
      tenantId: input.tenantId,
      job: input.job,
      actorUserId: input.actorUserId,
      audit: this.audit,
    };
  }
}

/** vehicle_stock_opening.csv: one opening-balance purchase per stock car. */
export class VehicleStockOpeningImportHandler extends VehicleStockImportHandler {
  readonly entityType = ImportEntityType.VEHICLE_STOCK_OPENING;

  protected async loadPlanner(
    input: ImportDryRunInput,
    records: Record<string, string>[],
  ) {
    const ctx = await loadOpeningContext(this.prisma, input, records);
    return (rowNo: number, record: Record<string, string>) =>
      planOpeningRow(rowNo, record, input.mapping, ctx);
  }

  protected totalsFor = addOpeningTotals;

  /** AUT-4697: without a dialog, payer, leasing and driver end with the stock intake; the report counts them. */
  protected override async withWriteEffects(
    tenantId: string,
    rows: DryRunRowResult[],
    totals: ImportJobTotals,
  ): Promise<ImportJobTotals> {
    const vehicleIds = rows
      .filter((row) => row.action === ImportRowAction.CREATE)
      .map((row) => (row.normalized as { vehicle_id: string }).vehicle_id);
    const today = dayToDate(viennaIsoDay(new Date())) as Date;
    const endedParties = await this.prisma.vehicleParty.count({
      where: {
        tenant_id: tenantId,
        vehicle_id: { in: vehicleIds },
        role: { in: [...HAND_OVER_PARTY_ROLES] },
        ...activeOnDay(today),
      },
    });
    return {
      ...totals,
      vehicle_stock: { ...totals.vehicle_stock!, ended_parties: endedParties },
    };
  }

  protected writeRow(
    tx: Prisma.TransactionClient,
    row: ImportApplyRow,
    input: ImportApplyInput,
  ): Promise<void> {
    return applyOpeningRow(tx, this.context(input), row);
  }
}

/** vehicle_stock_opening_costs.csv: the later costs of imported cars. */
export class VehicleStockOpeningCostImportHandler extends VehicleStockImportHandler {
  readonly entityType = ImportEntityType.VEHICLE_STOCK_OPENING_COST;

  protected async loadPlanner(
    input: ImportDryRunInput,
    records: Record<string, string>[],
  ) {
    const ctx = await loadCostContext(this.prisma, input, records);
    return (rowNo: number, record: Record<string, string>) =>
      planOpeningCostRow(rowNo, record, input.mapping, ctx);
  }

  protected totalsFor = addOpeningCostTotals;

  protected writeRow(
    tx: Prisma.TransactionClient,
    row: ImportApplyRow,
    input: ImportApplyInput,
  ): Promise<void> {
    return applyOpeningCostRow(tx, this.context(input), row);
  }
}
