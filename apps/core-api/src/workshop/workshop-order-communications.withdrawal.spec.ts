import { buildWorkshopOrderCommunications } from './workshop-order-communications.js';

const approval = (withdrawnAt: Date | null) => ({
  id: 'approval-a',
  workshop_estimate_version_id: 'version-1',
  channel: 'LINK' as const,
  decision: 'APPROVED' as const,
  decided_at: new Date('2027-01-04T09:00:00.000Z'),
  distance_contract: [{ withdrawn_at: withdrawnAt }],
});

const build = (withdrawnAt: Date | null) =>
  buildWorkshopOrderCommunications({
    emails: [],
    readyEmails: [],
    approvals: [approval(withdrawnAt)],
    overrunRecords: [],
    versionNumbers: new Map([['version-1', 2]]),
  });

describe('buildWorkshopOrderCommunications for a withdrawal (AUT-4239)', () => {
  it('adds the withdrawal after the approval it takes back', () => {
    const entries = build(new Date('2027-01-06T12:30:00.000Z'));

    expect(entries.map((entry) => entry.kind)).toEqual([
      'ESTIMATE_WITHDRAWN',
      'ESTIMATE_APPROVAL',
    ]);
    expect(entries[0]).toEqual({
      id: 'approval-a:withdrawn',
      kind: 'ESTIMATE_WITHDRAWN',
      channel: 'LINK',
      version: 2,
      occurred_at: '2027-01-06T12:30:00.000Z',
      status: null,
      decision: null,
      actor_name: null,
    });
  });

  it('adds nothing while the contract is not withdrawn', () => {
    expect(build(null).map((entry) => entry.kind)).toEqual([
      'ESTIMATE_APPROVAL',
    ]);
  });
});
