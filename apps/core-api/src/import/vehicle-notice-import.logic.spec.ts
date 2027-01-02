import { describe, expect, it } from 'vitest';
import {
  ImportRowAction,
  VehicleNoticeStatus,
  VehicleNoticeType,
} from '@prisma/client';
import { CANONICAL_ROW_ISSUE_CODES } from './canonical-csv-cell.util.js';
import { IMPORT_ERROR_CODES } from './import.constants.js';
import {
  planVehicleNoticeRows,
  type NoticePlanContext,
  type StoredNotice,
} from './vehicle-notice-import.logic.js';

const FIELDS = [
  'external_id',
  'vehicle_external_id',
  'type',
  'title',
  'body',
  'status',
  'due_date',
  'due_mileage',
  'external_ref',
  'created_at',
  'resolved_at',
];
const MAPPING = Object.fromEntries(FIELDS.map((name) => [name, name]));

const row = (rowNo: number, fields: Partial<Record<string, string>> = {}) => ({
  rowNo,
  record: {
    external_id: `NOTICE-${rowNo}`,
    vehicle_external_id: 'VEHICLE-001',
    type: 'RECALL',
    title: 'Synthetic recall',
    body: 'Check synthetic fastening',
    status: 'OPEN',
    due_date: '',
    due_mileage: '',
    external_ref: 'RECALL-001',
    created_at: '2026-10-01T09:00:00Z',
    resolved_at: '',
    ...fields,
  } as Record<string, string>,
});

const stored = (overrides: Partial<StoredNotice> = {}): StoredNotice => ({
  id: 'notice-1',
  vehicle_id: 'veh-1',
  type: VehicleNoticeType.RECALL,
  title: 'Synthetic recall',
  body: 'Check synthetic fastening',
  status: VehicleNoticeStatus.OPEN,
  due_date: null,
  due_mileage: null,
  external_ref: 'RECALL-001',
  resolved_at: null,
  ...overrides,
});

const context = (
  overrides: Partial<NoticePlanContext> = {},
): NoticePlanContext => ({
  vehicleIdByExternalId: new Map([['VEHICLE-001', 'veh-1']]),
  noticeIdByExternalId: new Map(),
  notices: [],
  options: { cutover_date: '2026-11-01' },
  today: '2026-12-05',
  ...overrides,
});

const plan = (
  rows: ReturnType<typeof row>[],
  overrides: Partial<NoticePlanContext> = {},
) => planVehicleNoticeRows(rows, MAPPING, context(overrides));

describe('planVehicleNoticeRows', () => {
  it('creates an open recall with its campaign code', () => {
    const [result] = plan([row(1)]);
    expect(result.errors).toEqual([]);
    expect(result.action).toBe(ImportRowAction.CREATE);
    expect(result.normalized).toMatchObject({
      type: 'RECALL',
      status: 'OPEN',
      external_ref: 'RECALL-001',
      vehicle_id: 'veh-1',
    });
  });

  it('requires a campaign code for campaigns and recalls but not for remarks', () => {
    const [recall, remark] = plan([
      row(1, { external_ref: '' }),
      row(2, { type: 'REMARK', external_ref: '', title: 'Wheel locks' }),
    ]);
    expect(recall.errors).toEqual([
      expect.objectContaining({
        code: 'IMPORT_VALUE_REQUIRED',
        field: 'external_ref',
      }),
    ]);
    expect(remark.errors).toEqual([]);
  });

  it('requires a due date or mileage for a service schedule', () => {
    const [result] = plan([
      row(1, { type: 'SERVICE_DUE', external_ref: 'SERVICE-1' }),
    ]);
    expect(result.errors[0]).toMatchObject({ field: 'due_date' });
  });

  it('rejects a long title, an unknown type and a bad mileage', () => {
    const results = plan([
      row(1, { title: 'x'.repeat(256) }),
      row(2, { type: 'BOGUS' }),
      row(3, { type: 'REMARK', external_ref: '', due_mileage: '12.5' }),
    ]);
    expect(results.map((item) => item.errors[0]?.field)).toEqual([
      'title',
      'type',
      'due_mileage',
    ]);
  });

  it('requires resolved_at for resolved rows and forbids it for open rows', () => {
    const [done, open, early] = plan([
      row(1, { status: 'DONE' }),
      row(2, { resolved_at: '2026-10-02T09:00:00Z' }),
      row(3, { status: 'DONE', resolved_at: '2026-09-01T09:00:00Z' }),
    ]);
    expect(done.errors[0]).toMatchObject({ field: 'resolved_at' });
    expect(open.errors[0]).toMatchObject({ field: 'resolved_at' });
    expect(early.errors[0].message).toContain('before created_at');
  });

  it('rejects timestamps after the cutover day', () => {
    const [result] = plan([row(1, { created_at: '2026-11-02T09:00:00Z' })]);
    expect(result.errors[0]).toMatchObject({ field: 'created_at' });
  });

  it('blocks an unknown vehicle', () => {
    const [result] = plan([row(1, { vehicle_external_id: 'NOPE' })]);
    expect(result.errors[0].code).toBe(
      CANONICAL_ROW_ISSUE_CODES.UNKNOWN_VEHICLE,
    );
  });

  it('blocks a duplicate external id in the file', () => {
    const results = plan([
      row(1, { external_id: 'SAME' }),
      row(2, { external_id: 'SAME', external_ref: 'RECALL-002' }),
    ]);
    expect(results[1].errors[0].code).toBe(
      IMPORT_ERROR_CODES.DUPLICATE_EXTERNAL_ID_IN_FILE,
    );
  });

  it('blocks two rows with the same vehicle, type and campaign code', () => {
    const results = plan([row(1), row(2)]);
    expect(results.every((item) => item.errors.length === 1)).toBe(true);
    expect(results[0].errors[0].code).toBe(
      CANONICAL_ROW_ISSUE_CODES.NATURAL_KEY_CONFLICT,
    );
  });

  it('allows one campaign code on different vehicles', () => {
    const results = plan(
      [row(1), row(2, { vehicle_external_id: 'VEHICLE-002' })],
      {
        vehicleIdByExternalId: new Map([
          ['VEHICLE-001', 'veh-1'],
          ['VEHICLE-002', 'veh-2'],
        ]),
      },
    );
    expect(results.map((item) => item.errors)).toEqual([[], []]);
  });

  it('blocks identical remark tuples as probable duplicates', () => {
    const remark = {
      type: 'REMARK',
      external_ref: '',
      title: 'Appointment only',
    };
    const results = plan([
      row(1, { ...remark, external_id: 'A' }),
      row(2, { ...remark, external_id: 'B' }),
    ]);
    expect(results.every((item) => item.errors.length === 1)).toBe(true);
  });

  it('blocks a natural key that exists without a mapping', () => {
    const [result] = plan([row(1)], { notices: [stored()] });
    expect(result.errors[0].code).toBe(
      CANONICAL_ROW_ISSUE_CODES.NATURAL_KEY_CONFLICT,
    );
  });

  it('keeps the reference of a date converted to HU/AU taken (AUT-4309)', () => {
    const [result] = plan(
      [row(1, { type: 'SERVICE_DUE', due_date: '2027-05-01' })],
      { notices: [stored({ type: VehicleNoticeType.HU_AU_DUE })] },
    );
    expect(result.errors[0].code).toBe(
      CANONICAL_ROW_ISSUE_CODES.NATURAL_KEY_CONFLICT,
    );
  });

  describe('replay against a mapped notice', () => {
    const mapped = {
      noticeIdByExternalId: new Map([['NOTICE-1', 'notice-1']]),
    };

    it('skips an identical open notice', () => {
      const [result] = plan([row(1)], { ...mapped, notices: [stored()] });
      expect(result.action).toBe(ImportRowAction.SKIP);
      expect(result.entity_id).toBe('notice-1');
    });

    it('warns instead of updating without update_existing', () => {
      const [result] = plan([row(1, { body: 'New text' })], {
        ...mapped,
        notices: [stored()],
      });
      expect(result.action).toBe(ImportRowAction.SKIP);
      expect(result.warnings[0].code).toBe(
        CANONICAL_ROW_ISSUE_CODES.UPDATE_NOT_ENABLED,
      );
    });

    it('updates an open notice with update_existing', () => {
      const [result] = plan([row(1, { body: 'New text' })], {
        ...mapped,
        notices: [stored()],
        options: { cutover_date: '2026-11-01', update_existing: true },
      });
      expect(result.action).toBe(ImportRowAction.UPDATE);
    });

    it('moves an open notice to DONE with update_existing', () => {
      const [result] = plan(
        [row(1, { status: 'DONE', resolved_at: '2026-10-20T08:00:00Z' })],
        {
          ...mapped,
          notices: [stored()],
          options: { cutover_date: '2026-11-01', update_existing: true },
        },
      );
      expect(result.action).toBe(ImportRowAction.UPDATE);
    });

    it('never reopens a resolved notice', () => {
      const [result] = plan([row(1)], {
        ...mapped,
        notices: [
          stored({
            status: VehicleNoticeStatus.DONE,
            resolved_at: '2026-10-20T08:00:00.000Z',
          }),
        ],
      });
      expect(result.errors[0].code).toBe(
        CANONICAL_ROW_ISSUE_CODES.EVIDENCE_IMMUTABLE,
      );
    });

    it('replays an identical resolved notice as a no-op', () => {
      const [result] = plan(
        [row(1, { status: 'DONE', resolved_at: '2026-10-20T08:00:00Z' })],
        {
          ...mapped,
          notices: [
            stored({
              status: VehicleNoticeStatus.DONE,
              resolved_at: '2026-10-20T08:00:00.000Z',
            }),
          ],
        },
      );
      expect(result.action).toBe(ImportRowAction.SKIP);
      expect(result.errors).toEqual([]);
    });

    it('blocks a changed type on a mapped id', () => {
      const [result] = plan([row(1, { type: 'CAMPAIGN' })], {
        ...mapped,
        notices: [stored()],
      });
      expect(result.errors[0].code).toBe(
        CANONICAL_ROW_ISSUE_CODES.IDENTITY_CHANGED,
      );
    });

    it('blocks a mapped notice that belongs to another vehicle', () => {
      const [result] = plan([row(1)], {
        ...mapped,
        notices: [stored({ vehicle_id: 'veh-9' })],
      });
      expect(result.errors[0].code).toBe(
        CANONICAL_ROW_ISSUE_CODES.IDENTITY_CHANGED,
      );
    });
  });
});
