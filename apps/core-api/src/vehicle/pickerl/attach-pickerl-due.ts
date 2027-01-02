import {
  AUSTAUSCHPLAKETTE_WARNING_CODE,
  computePickerlDue,
} from './compute-pickerl-due.js';
import { computeHuAuDue } from './compute-hu-au-due.js';
import { computePickerlNextSuggestion } from './compute-pickerl-next-suggestion.js';
import {
  selectPickerlComputationRecords,
  type PickerlBarrierFlags,
  type PickerlRecordSourceRow,
} from './apply-pickerl-record-selection.js';

type VehicleWithPickerlFields = {
  /** Required, so that a query that omits it does not compile (AUT-4309). */
  hu_au_applies: boolean;
  hu_au_due_date: Date | string | null;
  hu_au_due_idx?: number | null;
  first_registration_date?: Date | string | null;
  pickerl_annual?: boolean;
  inspection_records?: PickerlRecordSourceRow[];
  pickerl_barriers?: PickerlBarrierFlags;
};

function formatInspectionDate(value: Date | string | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().split('T')[0] ?? null;
}

export function attachPickerlDue<T extends VehicleWithPickerlFields>(
  vehicle: T,
  onDate: Date,
) {
  const {
    inspection_records = [],
    pickerl_barriers,
    // Internal HU/AU state (AUT-4309): the response carries it as `pickerl_due`.
    hu_au_applies,
    hu_au_due_date,
    hu_au_due_idx,
    ...rest
  } = vehicle;
  void hu_au_due_idx;
  // §57a rules are never applied to a German vehicle.
  if (hu_au_applies) {
    return {
      ...rest,
      pickerl_due: {
        ...computeHuAuDue(hu_au_due_date, onDate),
        last_inspected_on: null,
        next_suggestion: null,
      },
    };
  }
  const selection = selectPickerlComputationRecords(
    inspection_records,
    pickerl_barriers,
  );
  const orderedRecords = [...selection.records].sort(
    (left, right) =>
      new Date(left.inspected_on).getTime() -
      new Date(right.inspected_on).getTime(),
  );
  const latestRecord = orderedRecords[orderedRecords.length - 1];
  const base = computePickerlDue(
    {
      first_registration_date: vehicle.first_registration_date,
      pickerl_annual: vehicle.pickerl_annual,
    },
    selection.records,
    onDate,
  );
  // No Austauschplakette after a heavy defect (negative result without a later positive one).
  const warnings = pickerl_barriers?.negativeBarrier
    ? base.warnings.filter(
        (warning) => warning.code !== AUSTAUSCHPLAKETTE_WARNING_CODE,
      )
    : base.warnings;
  const pickerl_due = {
    ...base,
    status: selection.forceUnknown ? 'UNKNOWN' : base.status,
    warnings: [...warnings, ...selection.extraWarnings],
    last_inspected_on: formatInspectionDate(latestRecord?.inspected_on),
    next_suggestion: computePickerlNextSuggestion(
      vehicle.first_registration_date
        ? new Date(vehicle.first_registration_date)
        : null,
      orderedRecords,
      onDate,
      null,
      vehicle.pickerl_annual,
    ),
  };
  return {
    ...rest,
    pickerl_due,
  };
}
