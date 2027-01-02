import {
  ImportRowAction,
  VehicleNoticeStatus,
  VehicleNoticeType,
} from '@prisma/client';
import {
  CANONICAL_ROW_ISSUE_CODES,
  cell,
  invalidIssue,
  optionalDay,
  parseIsoDay,
  prepareCanonicalRow,
  requiredIssue,
  type PreparedBase,
} from './canonical-csv-cell.util.js';
import { assignImportUpdateFields } from './import-update-data.util.js';
import {
  decideOpenUpdate,
  parseMileage,
  preparedToResult,
  resolvePreparedVehicle,
} from './vehicle-import-shared.util.js';
import type {
  DryRunRowResult,
  ImportJobOptions,
  ImportRowIssue,
} from './import.types.js';

/** The `kind` tokens of the canonical vehicle_due_dates.csv. */
export const DUE_DATE_KIND = {
  INSPECTION_57A: 'INSPECTION_57A',
  SERVICE: 'SERVICE',
  /** German main and emissions inspection due date (AUT-4309). */
  HU_AU: 'HU_AU',
} as const;

export type DueDateKind = (typeof DUE_DATE_KIND)[keyof typeof DUE_DATE_KIND];

export type StoredInspection = {
  id: string;
  vehicle_id: string;
  inspected_on: string;
  plaketten_valid_until_year: number;
  plaketten_valid_until_month: number;
  station_name: string | null;
  notes: string | null;
};

export type StoredServiceNotice = {
  id: string;
  vehicle_id: string;
  external_ref: string | null;
  status: VehicleNoticeStatus;
  /** SERVICE_DUE, or HU_AU_DUE for an imported or converted HU/AU date. */
  type: VehicleNoticeType;
  body: string | null;
  due_date: string | null;
  due_mileage: number | null;
};

export type DueDatePlanContext = {
  vehicleIdByExternalId: Map<string, string>;
  /** Existing VEHICLE_DUE_DATE mappings: external id to inspection record or notice id. */
  dueIdByExternalId: Map<string, string>;
  /** PICKERL_57A records of the vehicles the file mentions. */
  inspections: StoredInspection[];
  /** SERVICE_DUE and HU_AU_DUE notices of the vehicles the file mentions. */
  serviceNotices: StoredServiceNotice[];
  options: ImportJobOptions;
  today: string;
  /** Vehicles that may get a HU/AU date: German ones only. */
  huAuVehicleIds: ReadonlySet<string>;
};

/** The plan context with lookups by id and by vehicle, built once per file. */
type IndexedDueCtx = DueDatePlanContext & {
  inspectionById: Map<string, StoredInspection>;
  noticeById: Map<string, StoredServiceNotice>;
  inspectionsByVehicle: Map<string, StoredInspection[]>;
  noticesByVehicle: Map<string, StoredServiceNotice[]>;
};

function groupByVehicle<T extends { vehicle_id: string }>(rows: T[]) {
  const grouped = new Map<string, T[]>();
  for (const row of rows) {
    const list = grouped.get(row.vehicle_id) ?? [];
    list.push(row);
    grouped.set(row.vehicle_id, list);
  }
  return grouped;
}

function indexContext(ctx: DueDatePlanContext): IndexedDueCtx {
  return {
    ...ctx,
    inspectionById: new Map(ctx.inspections.map((item) => [item.id, item])),
    noticeById: new Map(ctx.serviceNotices.map((item) => [item.id, item])),
    inspectionsByVehicle: groupByVehicle(ctx.inspections),
    noticesByVehicle: groupByVehicle(ctx.serviceNotices),
  };
}

export type DueDateCsvRow = { rowNo: number; record: Record<string, string> };

type CommonFields = {
  external_id: string;
  vehicle_external_id: string;
  external_ref: string | null;
  notes: string | null;
};

type NormalizedInspection = CommonFields & {
  kind: typeof DUE_DATE_KIND.INSPECTION_57A;
  inspected_on: string;
  plaketten_valid_until_year: number;
  plaketten_valid_until_month: number;
  station_name: string | null;
};

/** A scheduled date kept as a vehicle notice: a service or a German HU/AU. */
type NormalizedService = CommonFields & {
  kind: typeof DUE_DATE_KIND.SERVICE | typeof DUE_DATE_KIND.HU_AU;
  due_date: string | null;
  due_mileage: number | null;
};

type NormalizedDueRow = NormalizedInspection | NormalizedService;

type PreparedDue = PreparedBase<NormalizedDueRow>;

type Texts = (field: string) => string;

function blankIssues(
  texts: Texts,
  fields: string[],
  kind: string,
): ImportRowIssue[] {
  return fields
    .filter((field) => texts(field) !== '')
    .map((field) => invalidIssue(field, `${field} must be blank for ${kind}`));
}

function parseYear(raw: string, issues: ImportRowIssue[]): number {
  const year = /^\d{4}$/.test(raw) ? Number(raw) : Number.NaN;
  if (!(year >= 1900 && year <= 2100)) {
    issues.push(
      invalidIssue(
        'plaketten_valid_until_year',
        'plaketten_valid_until_year must be a year between 1900 and 2100',
      ),
    );
  }
  return year;
}

function parseMonth(raw: string, issues: ImportRowIssue[]): number {
  const month = /^([1-9]|1[0-2])$/.test(raw) ? Number(raw) : Number.NaN;
  if (Number.isNaN(month)) {
    issues.push(
      invalidIssue(
        'plaketten_valid_until_month',
        'plaketten_valid_until_month must be 1-12 without a leading zero',
      ),
    );
  }
  return month;
}

function checkInspectionDates(
  row: { inspected_on: string; year: number; month: number },
  cutoff: string,
  issues: ImportRowIssue[],
): void {
  if (row.inspected_on > cutoff) {
    issues.push(
      invalidIssue('inspected_on', `inspected_on cannot be after ${cutoff}`),
    );
  }
  const inspectedMonth =
    Number(row.inspected_on.slice(0, 4)) * 12 +
    Number(row.inspected_on.slice(5, 7));
  if (row.year * 12 + row.month < inspectedMonth) {
    issues.push(
      invalidIssue(
        'plaketten_valid_until_month',
        'plaketten_valid_until cannot be before the inspection month',
      ),
    );
  }
}

function normalizeInspection(
  common: CommonFields,
  texts: Texts,
  cutoff: string,
  issues: ImportRowIssue[],
): NormalizedInspection | null {
  issues.push(
    ...blankIssues(
      texts,
      ['due_date', 'due_mileage'],
      DUE_DATE_KIND.INSPECTION_57A,
    ),
  );
  const inspectedRaw = texts('inspected_on');
  const inspected_on = parseIsoDay(inspectedRaw);
  if (inspectedRaw === '') {
    issues.push(requiredIssue('inspected_on'));
  } else if (inspected_on === null) {
    issues.push(
      invalidIssue('inspected_on', 'inspected_on must be a YYYY-MM-DD date'),
    );
  }
  const year = parseYear(texts('plaketten_valid_until_year'), issues);
  const month = parseMonth(texts('plaketten_valid_until_month'), issues);
  if (inspected_on !== null && issues.length === 0) {
    checkInspectionDates({ inspected_on, year, month }, cutoff, issues);
  }
  if (issues.length > 0 || inspected_on === null) {
    return null;
  }
  return {
    ...common,
    kind: DUE_DATE_KIND.INSPECTION_57A,
    inspected_on,
    plaketten_valid_until_year: year,
    plaketten_valid_until_month: month,
    station_name: texts('station_name') || null,
  };
}

/** HU/AU is a date only: no mileage, and the date is taken as entered (AUT-4309). */
function huAuIssues(texts: Texts, issues: ImportRowIssue[]): void {
  issues.push(...blankIssues(texts, ['due_mileage'], DUE_DATE_KIND.HU_AU));
  if (texts('due_date') === '') {
    issues.push(requiredIssue('due_date'));
  }
}

function normalizeService(
  common: CommonFields,
  texts: Texts,
  issues: ImportRowIssue[],
): NormalizedService | null {
  const kind =
    texts('kind') === DUE_DATE_KIND.HU_AU
      ? DUE_DATE_KIND.HU_AU
      : DUE_DATE_KIND.SERVICE;
  issues.push(
    ...blankIssues(
      texts,
      [
        'inspected_on',
        'plaketten_valid_until_year',
        'plaketten_valid_until_month',
        'station_name',
      ],
      kind,
    ),
  );
  if (kind === DUE_DATE_KIND.HU_AU) {
    huAuIssues(texts, issues);
  }
  if (common.external_ref === null) {
    issues.push(requiredIssue('external_ref'));
  }
  const due_date = optionalDay(texts('due_date'), 'due_date', issues);
  const due_mileage = parseMileage(texts('due_mileage'), issues);
  if (due_date === null && due_mileage === null && issues.length === 0) {
    issues.push(
      invalidIssue('due_date', 'SERVICE requires due_date and/or due_mileage'),
    );
  }
  return issues.length > 0 ? null : { ...common, kind, due_date, due_mileage };
}

function headerIssues(texts: Texts): ImportRowIssue[] {
  const issues = ['external_id', 'vehicle_external_id', 'kind']
    .filter((field) => texts(field) === '')
    .map(requiredIssue);
  const kind = texts('kind');
  if (kind !== '' && !Object.values<string>(DUE_DATE_KIND).includes(kind)) {
    issues.push(invalidIssue('kind', `kind "${kind}" is not allowed`));
  }
  return issues;
}

function normalizeDueRow(
  record: Record<string, string>,
  mapping: Record<string, string>,
  cutoff: string,
): { row: NormalizedDueRow | null; issues: ImportRowIssue[] } {
  const texts: Texts = (field) => cell(record, mapping, field);
  const issues = headerIssues(texts);
  if (issues.length > 0) {
    return { row: null, issues };
  }
  const common: CommonFields = {
    external_id: texts('external_id'),
    vehicle_external_id: texts('vehicle_external_id'),
    external_ref: texts('external_ref') || null,
    notes: texts('notes') || null,
  };
  const row =
    texts('kind') === DUE_DATE_KIND.INSPECTION_57A
      ? normalizeInspection(common, texts, cutoff, issues)
      : normalizeService(common, texts, issues);
  return { row, issues };
}

function conflictIssue(field: string, message: string): ImportRowIssue {
  return {
    code: CANONICAL_ROW_ISSUE_CODES.NATURAL_KEY_CONFLICT,
    message,
    field,
  };
}

function identityIssue(message: string): ImportRowIssue {
  return {
    code: CANONICAL_ROW_ISSUE_CODES.IDENTITY_CHANGED,
    message,
    field: 'external_id',
  };
}

function evidenceIssue(message: string): ImportRowIssue {
  return { code: CANONICAL_ROW_ISSUE_CODES.EVIDENCE_IMMUTABLE, message };
}

/** Blank notes and station never clear a stored value, so only supplied cells can differ. */
function resolveStoredInspection(
  prepared: PreparedDue,
  row: NormalizedInspection,
  stored: StoredInspection,
): void {
  prepared.entityId = stored.id;
  const differs =
    stored.inspected_on !== row.inspected_on ||
    stored.plaketten_valid_until_year !== row.plaketten_valid_until_year ||
    stored.plaketten_valid_until_month !== row.plaketten_valid_until_month ||
    (row.station_name !== null && row.station_name !== stored.station_name) ||
    (row.notes !== null && row.notes !== stored.notes);
  if (differs) {
    prepared.issues.push(
      evidenceIssue('Inspection evidence is immutable; supplied changes block'),
    );
    return;
  }
  prepared.action = ImportRowAction.SKIP;
}

function serviceDiffers(
  row: NormalizedService,
  stored: StoredServiceNotice,
  options: ImportJobOptions,
): boolean {
  const existing: Record<string, unknown> = {
    due_date: stored.due_date,
    due_mileage: stored.due_mileage,
    body: stored.body,
  };
  const changes = assignImportUpdateFields(
    existing,
    [
      ['due_date', row.due_date],
      ['due_mileage', row.due_mileage],
      ['body', row.notes],
    ],
    options,
  );
  return Object.entries(changes).some(
    ([field, value]) => value !== existing[field],
  );
}

function resolveStoredService(
  prepared: PreparedDue,
  row: NormalizedService,
  stored: StoredServiceNotice,
  options: ImportJobOptions,
): void {
  prepared.entityId = stored.id;
  if (stored.external_ref !== row.external_ref) {
    prepared.issues.push(
      identityIssue(
        'The schedule reference of a mapped due date cannot change',
      ),
    );
    return;
  }
  if (stored.status !== VehicleNoticeStatus.OPEN) {
    prepared.issues.push(
      evidenceIssue('The notice was resolved locally and cannot be reopened'),
    );
    return;
  }
  decideOpenUpdate(prepared, serviceDiffers(row, stored, options), options);
}

/** A SERVICE row still finds its date after it was converted to HU/AU (AUT-4309). */
function findsNotice(
  row: NormalizedDueRow,
  notice: StoredServiceNotice,
): row is NormalizedService {
  if (row.kind === DUE_DATE_KIND.HU_AU) {
    return notice.type === VehicleNoticeType.HU_AU_DUE;
  }
  return row.kind === DUE_DATE_KIND.SERVICE;
}

function resolveMapped(
  prepared: PreparedDue,
  row: NormalizedDueRow,
  mappedId: string,
  ctx: IndexedDueCtx,
): void {
  const vehicleId = prepared.vehicleId as string;
  const inspection = ctx.inspectionById.get(mappedId);
  const notice = ctx.noticeById.get(mappedId);
  const target = inspection ?? notice;
  if (!target || target.vehicle_id !== vehicleId) {
    prepared.issues.push(
      identityIssue('The mapped target does not belong to this vehicle'),
    );
  } else if (row.kind === DUE_DATE_KIND.INSPECTION_57A && inspection) {
    resolveStoredInspection(prepared, row, inspection);
  } else if (notice && findsNotice(row, notice)) {
    resolveStoredService(prepared, row, notice, ctx.options);
  } else {
    prepared.issues.push(
      identityIssue('The kind of a mapped due date cannot change'),
    );
  }
}

function checkAgainstStored(
  prepared: PreparedDue,
  row: NormalizedDueRow,
  ctx: IndexedDueCtx,
): void {
  const vehicleId = prepared.vehicleId as string;
  const clash =
    row.kind === DUE_DATE_KIND.INSPECTION_57A
      ? (ctx.inspectionsByVehicle.get(vehicleId) ?? []).some(
          (item) => item.inspected_on === row.inspected_on,
        )
      : (ctx.noticesByVehicle.get(vehicleId) ?? []).some(
          (item) => item.external_ref === row.external_ref,
        );
  if (clash) {
    prepared.issues.push(
      conflictIssue(
        'external_id',
        'A target record with the same natural key exists without a mapping',
      ),
    );
  }
}

/** Resolves the vehicle and matches the row to a mapped or natural-key target. */
function resolveRow(prepared: PreparedDue, ctx: IndexedDueCtx): void {
  const row = prepared.row as NormalizedDueRow;
  if (
    !resolvePreparedVehicle(
      prepared,
      ctx.vehicleIdByExternalId,
      row.vehicle_external_id,
    )
  ) {
    return;
  }
  if (
    row.kind === DUE_DATE_KIND.HU_AU &&
    !ctx.huAuVehicleIds.has(prepared.vehicleId as string)
  ) {
    prepared.issues.push(
      invalidIssue('kind', 'HU_AU is only available for German vehicles'),
    );
    return;
  }
  const mappedId = ctx.dueIdByExternalId.get(row.external_id);
  if (mappedId) {
    resolveMapped(prepared, row, mappedId, ctx);
  } else {
    checkAgainstStored(prepared, row, ctx);
  }
}

function prepareRow(
  csv: DueDateCsvRow,
  mapping: Record<string, string>,
  ctx: IndexedDueCtx,
  seen: Map<string, number>,
): PreparedDue {
  const cutoff = ctx.options.cutover_date ?? ctx.today;
  return prepareCanonicalRow<NormalizedDueRow>(
    csv,
    mapping,
    (record) => normalizeDueRow(record, mapping, cutoff),
    seen,
    (prepared) => resolveRow(prepared, ctx),
  );
}

/** Natural keys inside the file: same vehicle and day, report reference, or schedule reference. */
function naturalKeys(item: PreparedDue): string[] {
  const row = item.row as NormalizedDueRow;
  const vehicle = item.vehicleId as string;
  if (row.kind !== DUE_DATE_KIND.INSPECTION_57A) {
    return [`${vehicle}|service|${row.external_ref}`];
  }
  return [
    `${vehicle}|day|${row.inspected_on}`,
    ...(row.external_ref ? [`${vehicle}|report|${row.external_ref}`] : []),
  ];
}

function flagFileConflicts(prepared: PreparedDue[]): void {
  const live = prepared.filter((item) => item.issues.length === 0 && item.row);
  const counts = new Map<string, number>();
  for (const item of live) {
    for (const key of naturalKeys(item)) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  for (const item of live) {
    if (naturalKeys(item).some((key) => (counts.get(key) ?? 0) > 1)) {
      item.issues.push(
        conflictIssue(
          'external_id',
          'Another row in this file has the same natural key; same-day corrections need the evidence workflow',
        ),
      );
    }
  }
}

/** Plans every vehicle_due_dates.csv row against the file itself and the target records. */
export function planVehicleDueDateRows(
  rows: DueDateCsvRow[],
  mapping: Record<string, string>,
  ctx: DueDatePlanContext,
): DryRunRowResult[] {
  const seen = new Map<string, number>();
  const indexed = indexContext(ctx);
  const prepared = rows.map((csv) => prepareRow(csv, mapping, indexed, seen));
  flagFileConflicts(prepared);
  return prepared.map(preparedToResult);
}
