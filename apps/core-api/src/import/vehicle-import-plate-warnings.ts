import { ImportRowAction } from '@prisma/client';
import { normalizePlate } from '../vehicle/vehicle-plate.util.js';
import { rowToRecord, type ParsedCsv } from './csv-parse.util.js';
import { dryRunRowNoForSlice } from './import-dry-run-plan-budget.js';
import { ImportFileCache } from './import-file-cache.js';
import type { ImportDryRunInput } from './import-type-handler.js';
import type {
  DryRunRowResult,
  ImportJobOptions,
  ImportRowIssue,
} from './import.types.js';

/** Compact plate to the first row of the file that names it; only plates named more than once. */
export type RepeatedFilePlates = Map<string, number>;

function createPlateCollector(
  column: string,
  rowNoOf: (indexInSlice: number, rowsBefore: number) => number,
) {
  const firstRows = new Map<string, number>();
  const repeated: RepeatedFilePlates = new Map();
  let rowsBefore = 0;
  return {
    repeated,
    add(slice: ParsedCsv): void {
      slice.rows.forEach((cells, index) => {
        const plate = normalizePlate(
          rowToRecord(slice.headers, cells)[column]?.trim(),
        );
        if (!plate) {
          return;
        }
        const first = firstRows.get(plate);
        if (first === undefined) {
          firstRows.set(plate, rowNoOf(index, rowsBefore));
        } else {
          repeated.set(plate, first);
        }
      });
      rowsBefore += slice.rows.length;
    },
  };
}

/**
 * The plates an upload names more than once. A background dry run plans one batch (or one
 * reconcile unit) at a time, so it reads the file through `input.fileSlices` and remembers
 * the result per file content and mapped column.
 */
export class FilePlateIndex {
  private readonly cache = new ImportFileCache<RepeatedFilePlates>();

  async load(
    input: ImportDryRunInput,
    parsed: ParsedCsv,
  ): Promise<RepeatedFilePlates> {
    const column = input.mapping.plate;
    const { fileSlices, planBudget } = input;
    if (!column) {
      return new Map();
    }
    if (!fileSlices) {
      const collector = createPlateCollector(column, (index) =>
        dryRunRowNoForSlice(planBudget, index),
      );
      collector.add(parsed);
      return collector.repeated;
    }
    return this.cache.load(
      JSON.stringify([parsed.sha256, column]),
      async () => {
        const collector = createPlateCollector(
          column,
          (index, rowsBefore) => rowsBefore + index + 1,
        );
        for await (const slice of fileSlices()) {
          collector.add(slice);
        }
        return collector.repeated;
      },
    );
  }
}

export type PlateWarningContext = {
  /** Compact plate to the stored vehicles of the tenant that carry it. */
  plateHolders: Map<string, string[]>;
  vehicleById: Map<string, Record<string, unknown>>;
  repeatedFilePlates: RepeatedFilePlates;
};

/** Whether applying the row puts the file's plate on a vehicle. */
function writesPlate(
  result: DryRunRowResult,
  context: PlateWarningContext,
  options: ImportJobOptions,
): boolean {
  if (result.action === ImportRowAction.CREATE) {
    return true;
  }
  if (result.action !== ImportRowAction.UPDATE) {
    return false;
  }
  const stored = context.vehicleById.get(result.entity_id ?? '');
  return !(options.fill_empty_only === true && stored?.plate);
}

function plateInUseWarning(
  plate: string,
  vehicle: Record<string, unknown>,
): ImportRowIssue {
  const name = `${String(vehicle.make)} ${String(vehicle.model)}`;
  const vin = typeof vehicle.vin === 'string' ? vehicle.vin : '';
  if (!vin) {
    return {
      code: 'IMPORT_PLATE_IN_USE_NO_VIN',
      message: `Plate ${plate} already belongs to ${name} (no VIN)`,
      params: { plate, vehicle: name },
    };
  }
  return {
    code: 'IMPORT_PLATE_IN_USE',
    message: `Plate ${plate} already belongs to ${name} (VIN ${vin})`,
    params: { plate, vehicle: name, vin },
  };
}

function duplicatePlateWarning(plate: string, row: number): ImportRowIssue {
  return {
    code: 'IMPORT_DUPLICATE_PLATE_IN_FILE',
    message: `Plate ${plate} is also on row ${row}`,
    params: { plate, row: String(row) },
  };
}

/**
 * Warns when the row gives a vehicle a plate that another stored vehicle or an earlier row
 * of the file already has. Plates move between vehicles, so this never blocks the import.
 */
export function addPlateWarnings(
  result: DryRunRowResult,
  context: PlateWarningContext,
  options: ImportJobOptions,
): DryRunRowResult {
  const plate = result.normalized?.plate;
  if (typeof plate !== 'string' || !writesPlate(result, context, options)) {
    return result;
  }
  const compact = normalizePlate(plate) ?? '';
  const warnings = [...result.warnings];

  const holderId = context.plateHolders
    .get(compact)
    ?.find((id) => id !== result.entity_id);
  const holder = context.vehicleById.get(holderId ?? '');
  if (holder) {
    warnings.push(plateInUseWarning(plate, holder));
  }

  const firstRow = context.repeatedFilePlates.get(compact);
  if (firstRow !== undefined && firstRow < result.row_no) {
    warnings.push(duplicatePlateWarning(plate, firstRow));
  }

  return { ...result, warnings };
}
