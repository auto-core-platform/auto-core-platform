import { describe, expect, it } from '@jest/globals';
import { WorkshopEstimateStatus } from '@prisma/client';
import {
  declinedWorkOf,
  type DecidedVersion,
} from './workshop-declined-work.service.js';

const DECIDED_AT = new Date('2026-03-02T10:00:00.000Z');

function version(
  status: WorkshopEstimateStatus,
  declined: string[],
): DecidedVersion {
  return {
    estimate_id: 'estimate-1',
    status,
    declined_task_ids: declined,
    snapshot: {
      lines: [
        { task_id: 'brakes', gross: '160.08' },
        { task_id: 'oil', gross: '119.99' },
      ],
      selection: {
        tasks: [
          { task_id: 'brakes', title: 'Bremsen', mandatory: false },
          { task_id: 'oil', title: 'Ölwechsel', mandatory: false },
        ],
      },
    },
    approvals: [{ decided_at: DECIDED_AT }],
    estimate: {
      estimate_number: 'KV-1',
      workshop_order: { id: 'order-1', order_number: 'WO-1' },
    },
  };
}

const titles = (versions: DecidedVersion[]) =>
  declinedWorkOf(versions).map((row) => row.title);

describe('declined work of a vehicle (AUT-3886)', () => {
  it('lists the tasks left out of a partial approval with their recommended gross', () => {
    expect(
      declinedWorkOf([version(WorkshopEstimateStatus.APPROVED, ['oil'])]),
    ).toEqual([
      {
        title: 'Ölwechsel',
        declined_at: DECIDED_AT.toISOString(),
        gross: '119.99',
        estimate_number: 'KV-1',
        workshop_order_id: 'order-1',
        order_number: 'WO-1',
      },
    ]);
  });

  it('lists every task of a declined estimate', () => {
    expect(
      titles([version(WorkshopEstimateStatus.DECLINED, [])]).sort(),
    ).toEqual(['Bremsen', 'Ölwechsel']);
  });

  it('drops a task a later version approved, and keeps earlier approvals on a later decline', () => {
    expect(
      titles([
        version(WorkshopEstimateStatus.APPROVED, ['oil']),
        version(WorkshopEstimateStatus.APPROVED, []),
      ]),
    ).toEqual([]);
    expect(
      titles([
        version(WorkshopEstimateStatus.APPROVED, ['oil']),
        version(WorkshopEstimateStatus.DECLINED, []),
      ]),
    ).toEqual(['Ölwechsel']);
  });
});
