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

const MAX_TITLE_LENGTH = 255;
const TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

/** HU/AU dates come in through vehicle_due_dates.csv, which checks the country (AUT-4309). */
const { HU_AU_DUE: huAuType, ...IMPORTABLE_TYPES } = VehicleNoticeType;

/** Types whose `external_ref` is a campaign code or schedule reference and a natural key. */
const REFERENCE_REQUIRED_TYPES: readonly VehicleNoticeType[] = [
  VehicleNoticeType.CAMPAIGN,
  VehicleNoticeType.RECALL,
  VehicleNoticeType.SERVICE_DUE,
];

export type StoredNotice = {
  id: string;
  vehicle_id: string;
  type: VehicleNoticeType;
  title: string;
  body: string | null;
  status: VehicleNoticeStatus;
  due_date: string | null;
  due_mileage: number | null;
  external_ref: string | null;
  resolved_at: string | null;
};

export type NoticePlanContext = {
  vehicleIdByExternalId: Map<string, string>;
  /** Existing VEHICLE_NOTICE mappings: external id to notice id. */
  noticeIdByExternalId: Map<string, string>;
  /** Notices of the vehicles the file mentions. */
  notices: StoredNotice[];
  options: ImportJobOptions;
  today: string;
};

export type NoticeCsvRow = { rowNo: number; record: Record<string, string> };

type NormalizedNotice = {
  external_id: string;
  vehicle_external_id: string;
  type: VehicleNoticeType;
  title: string;
  body: string | null;
  status: VehicleNoticeStatus;
  due_date: string | null;
  due_mileage: number | null;
  external_ref: string | null;
  source_created_at: string | null;
  resolved_at: string | null;
};

type PreparedNotice = PreparedBase<NormalizedNotice>;
type Texts = (field: string) => string;

function enumValue<T extends string>(
  raw: string,
  field: string,
  allowed: Record<string, T>,
  issues: ImportRowIssue[],
): T | null {
  if (raw === '') {
    issues.push(requiredIssue(field));
    return null;
  }
  const match = Object.values(allowed).find((value) => value === raw);
  if (!match) {
    issues.push(invalidIssue(field, `${field} "${raw}" is not allowed`));
    return null;
  }
  return match;
}

/** ISO timestamp as an instant string, or null with an issue when blank-invalid. */
function optionalTimestamp(
  raw: string,
  field: string,
  cutoff: string,
  issues: ImportRowIssue[],
): string | null {
  if (raw === '') {
    return null;
  }
  const instant = TIMESTAMP_PATTERN.test(raw) ? new Date(raw) : null;
  if (!instant || Number.isNaN(instant.getTime())) {
    issues.push(
      invalidIssue(field, `${field} must be an ISO 8601 timestamp with offset`),
    );
    return null;
  }
  if (instant.toISOString().slice(0, 10) > cutoff) {
    issues.push(invalidIssue(field, `${field} cannot be after ${cutoff}`));
    return null;
  }
  return instant.toISOString();
}

function checkTitle(title: string, issues: ImportRowIssue[]): void {
  if (title === '') {
    issues.push(requiredIssue('title'));
  } else if (title.length > MAX_TITLE_LENGTH) {
    issues.push(
      invalidIssue('title', `title must be at most ${MAX_TITLE_LENGTH} chars`),
    );
  }
}

type ConditionalFields = Pick<
  NormalizedNotice,
  | 'type'
  | 'status'
  | 'external_ref'
  | 'due_date'
  | 'due_mileage'
  | 'resolved_at'
  | 'source_created_at'
>;

function checkTypeRules(
  row: ConditionalFields,
  issues: ImportRowIssue[],
): void {
  if (REFERENCE_REQUIRED_TYPES.includes(row.type) && !row.external_ref) {
    issues.push(requiredIssue('external_ref'));
  }
  if (
    row.type === VehicleNoticeType.SERVICE_DUE &&
    row.due_date === null &&
    row.due_mileage === null
  ) {
    issues.push(
      invalidIssue(
        'due_date',
        'SERVICE_DUE requires due_date and/or due_mileage',
      ),
    );
  }
}

function resolutionIssue(row: ConditionalFields): ImportRowIssue | null {
  const terminal = row.status !== VehicleNoticeStatus.OPEN;
  if (terminal && row.resolved_at === null) {
    return requiredIssue('resolved_at');
  }
  if (!terminal && row.resolved_at !== null) {
    return invalidIssue('resolved_at', 'resolved_at must be blank for OPEN');
  }
  if (
    row.resolved_at !== null &&
    row.source_created_at !== null &&
    row.resolved_at < row.source_created_at
  ) {
    return invalidIssue(
      'resolved_at',
      'resolved_at cannot be before created_at',
    );
  }
  return null;
}

function checkConditionals(
  row: ConditionalFields,
  issues: ImportRowIssue[],
): void {
  checkTypeRules(row, issues);
  const issue = resolutionIssue(row);
  if (issue) {
    issues.push(issue);
  }
}

function normalizeRow(
  record: Record<string, string>,
  mapping: Record<string, string>,
  cutoff: string,
): { row: NormalizedNotice | null; issues: ImportRowIssue[] } {
  const texts: Texts = (field) => cell(record, mapping, field);
  const issues: ImportRowIssue[] = ['external_id', 'vehicle_external_id']
    .filter((field) => texts(field) === '')
    .map(requiredIssue);
  const type = enumValue(texts('type'), 'type', IMPORTABLE_TYPES, issues);
  const status = enumValue(
    texts('status'),
    'status',
    VehicleNoticeStatus,
    issues,
  );
  checkTitle(texts('title'), issues);
  const due_date = optionalDay(texts('due_date'), 'due_date', issues);
  const due_mileage = parseMileage(texts('due_mileage'), issues);
  const source_created_at = optionalTimestamp(
    texts('created_at'),
    'created_at',
    cutoff,
    issues,
  );
  const resolved_at = optionalTimestamp(
    texts('resolved_at'),
    'resolved_at',
    cutoff,
    issues,
  );
  if (issues.length > 0 || type === null || status === null) {
    return { row: null, issues };
  }
  const row: NormalizedNotice = {
    external_id: texts('external_id'),
    vehicle_external_id: texts('vehicle_external_id'),
    type,
    title: texts('title'),
    body: texts('body') || null,
    status,
    due_date,
    due_mileage,
    external_ref: texts('external_ref') || null,
    source_created_at,
    resolved_at,
  };
  checkConditionals(row, issues);
  return { row: issues.length > 0 ? null : row, issues };
}

function conflictIssue(message: string): ImportRowIssue {
  return {
    code: CANONICAL_ROW_ISSUE_CODES.NATURAL_KEY_CONFLICT,
    message,
    field: 'external_id',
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

function textChanges(
  row: NormalizedNotice,
  stored: StoredNotice,
  options: ImportJobOptions,
): Record<string, unknown> {
  const existing: Record<string, unknown> = {
    title: stored.title,
    body: stored.body,
    due_date: stored.due_date,
    due_mileage: stored.due_mileage,
  };
  const changes = assignImportUpdateFields(
    existing,
    [
      // A converted HU/AU date keeps its name.
      ['title', stored.type === huAuType ? stored.title : row.title],
      ['body', row.body],
      ['due_date', row.due_date],
      ['due_mileage', row.due_mileage],
    ],
    options,
  );
  return Object.fromEntries(
    Object.entries(changes).filter(([key, value]) => value !== existing[key]),
  );
}

/** A resolved target is evidence: the same resolution replays as a no-op, anything else blocks. */
function resolveTerminalStored(
  prepared: PreparedNotice,
  row: NormalizedNotice,
  stored: StoredNotice,
): void {
  const same =
    row.status === stored.status &&
    row.resolved_at === stored.resolved_at &&
    Object.keys(textChanges(row, stored, {})).length === 0;
  if (same) {
    prepared.action = ImportRowAction.SKIP;
    return;
  }
  prepared.issues.push(
    evidenceIssue(
      row.status === VehicleNoticeStatus.OPEN
        ? 'The notice was resolved and cannot be reopened'
        : 'Resolved notice evidence is immutable',
    ),
  );
}

function resolveOpenStored(
  prepared: PreparedNotice,
  row: NormalizedNotice,
  stored: StoredNotice,
  options: ImportJobOptions,
): void {
  const transition = row.status !== VehicleNoticeStatus.OPEN;
  const changes = textChanges(row, stored, options);
  decideOpenUpdate(
    prepared,
    transition || Object.keys(changes).length > 0,
    options,
  );
}

function resolveMapped(
  prepared: PreparedNotice,
  row: NormalizedNotice,
  stored: StoredNotice | undefined,
  options: ImportJobOptions,
): void {
  if (!stored || stored.vehicle_id !== prepared.vehicleId) {
    prepared.issues.push(
      identityIssue('The mapped notice does not belong to this vehicle'),
    );
    return;
  }
  prepared.entityId = stored.id;
  // A SERVICE_DUE notice converted to HU/AU still replays as the date it was (AUT-4309).
  const converted =
    stored.type === huAuType && row.type === VehicleNoticeType.SERVICE_DUE;
  if (stored.type !== row.type && !converted) {
    prepared.issues.push(
      identityIssue('The type of a mapped notice cannot change'),
    );
  } else if (stored.status === VehicleNoticeStatus.OPEN) {
    resolveOpenStored(prepared, row, stored, options);
  } else {
    resolveTerminalStored(prepared, row, stored);
  }
}

function referenceKey(
  vehicleId: string,
  type: VehicleNoticeType,
  ref: string | null,
): string | null {
  // A SERVICE_DUE date converted to HU/AU keeps its reference taken (AUT-4309).
  const referenceType =
    type === VehicleNoticeType.HU_AU_DUE ? VehicleNoticeType.SERVICE_DUE : type;
  return ref && REFERENCE_REQUIRED_TYPES.includes(referenceType)
    ? `${vehicleId}|${referenceType}|ref|${ref}`
    : null;
}

function checkAgainstStored(
  prepared: PreparedNotice,
  row: NormalizedNotice,
  notices: StoredNotice[],
): void {
  const key = referenceKey(
    prepared.vehicleId as string,
    row.type,
    row.external_ref,
  );
  const clash = notices.some(
    (stored) =>
      stored.vehicle_id === prepared.vehicleId &&
      key !== null &&
      referenceKey(stored.vehicle_id, stored.type, stored.external_ref) === key,
  );
  if (clash) {
    prepared.issues.push(
      conflictIssue(
        'A target notice with the same natural key exists without a mapping',
      ),
    );
  }
}

function resolveRow(
  prepared: PreparedNotice,
  ctx: NoticePlanContext,
  noticeById: Map<string, StoredNotice>,
): void {
  const row = prepared.row as NormalizedNotice;
  if (
    !resolvePreparedVehicle(
      prepared,
      ctx.vehicleIdByExternalId,
      row.vehicle_external_id,
    )
  ) {
    return;
  }
  const mappedId = ctx.noticeIdByExternalId.get(row.external_id);
  if (mappedId) {
    resolveMapped(prepared, row, noticeById.get(mappedId), ctx.options);
  } else {
    checkAgainstStored(prepared, row, ctx.notices);
  }
}

/** Natural keys inside the file: campaign/recall/schedule reference, or an identical remark tuple. */
function fileKey(item: PreparedNotice): string {
  const row = item.row as NormalizedNotice;
  const vehicle = item.vehicleId as string;
  return (
    referenceKey(vehicle, row.type, row.external_ref) ??
    [
      vehicle,
      row.type,
      'text',
      row.title,
      row.body ?? '',
      row.source_created_at ?? '',
    ].join('|')
  );
}

function flagFileConflicts(prepared: PreparedNotice[]): void {
  const live = prepared.filter((item) => item.issues.length === 0 && item.row);
  const counts = new Map<string, number>();
  for (const item of live) {
    counts.set(fileKey(item), (counts.get(fileKey(item)) ?? 0) + 1);
  }
  for (const item of live) {
    if ((counts.get(fileKey(item)) ?? 0) > 1) {
      item.issues.push(
        conflictIssue('Another row in this file has the same natural key'),
      );
    }
  }
}

/** Plans every vehicle_notices.csv row against the file itself and the target records. */
export function planVehicleNoticeRows(
  rows: NoticeCsvRow[],
  mapping: Record<string, string>,
  ctx: NoticePlanContext,
): DryRunRowResult[] {
  const seen = new Map<string, number>();
  const noticeById = new Map(ctx.notices.map((notice) => [notice.id, notice]));
  const cutoff = ctx.options.cutover_date ?? ctx.today;
  const prepared = rows.map((csv) =>
    prepareCanonicalRow<NormalizedNotice>(
      csv,
      mapping,
      (record) => normalizeRow(record, mapping, cutoff),
      seen,
      (item) => resolveRow(item, ctx, noticeById),
    ),
  );
  flagFileConflicts(prepared);
  return prepared.map(preparedToResult);
}
