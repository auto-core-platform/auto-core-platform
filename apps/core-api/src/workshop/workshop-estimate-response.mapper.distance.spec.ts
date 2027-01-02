import {
  toWorkshopEstimateVersionSummaryDto,
  workshopEstimateApprovalSelect,
} from './workshop-estimate-response.mapper.js';

type Row = Parameters<typeof toWorkshopEstimateVersionSummaryDto>[0];

const approval = (distance: unknown[]) => ({
  channel: 'LINK',
  decision: 'APPROVED',
  decided_at: new Date('2027-01-04T09:00:00.000Z'),
  createdAt: new Date('2027-01-04T09:00:00.000Z'),
  revoked_at: null,
  recorded_by_user: null,
  amount_quoted_gross: null,
  distance_contract: distance,
});

const summary = (approvals: unknown[]) =>
  toWorkshopEstimateVersionSummaryDto({
    approvals,
    customer_questions: [],
  } as unknown as Row);

describe('workshop estimate distance contract (AUT-4239)', () => {
  it('shows the early start, the end of the period and the withdrawal', () => {
    const dto = summary([
      approval([
        {
          early_start_requested: false,
          withdrawal_ends_at: new Date('2027-01-18T23:00:00.000Z'),
          withdrawn_at: new Date('2027-01-06T12:30:00.000Z'),
        },
      ]),
    ]);

    expect(dto.distance_contract).toEqual({
      early_start_requested: false,
      withdrawal_ends_at: '2027-01-18T23:00:00.000Z',
      withdrawn_at: '2027-01-06T12:30:00.000Z',
    });
  });

  it('is null for an order without a distance contract', () => {
    expect(summary([approval([])]).distance_contract).toBeNull();
    expect(summary([]).distance_contract).toBeNull();
  });

  const contract = (withdrawn_at: Date | null) => ({
    early_start_requested: false,
    withdrawal_ends_at: new Date('2027-01-18T23:00:00.000Z'),
    withdrawn_at,
  });
  const revoked = (withdrawnAt: Date | null) => ({
    ...approval([contract(withdrawnAt)]),
    revoked_at: new Date('2027-01-07T09:00:00.000Z'),
  });

  it('drops the remote order of a revoked decision once another decision counts', () => {
    const withdrawn = new Date('2027-01-06T12:30:00.000Z');

    expect(
      summary([approval([]), revoked(null)]).distance_contract,
    ).toBeNull();
    expect(
      summary([approval([]), revoked(withdrawn)]).distance_contract,
    ).toBeNull();
  });

  it('keeps a recorded withdrawal while every decision is revoked', () => {
    const withdrawn = new Date('2027-01-06T12:30:00.000Z');

    expect(summary([revoked(withdrawn)]).distance_contract).toMatchObject({
      withdrawn_at: '2027-01-06T12:30:00.000Z',
    });
    expect(summary([revoked(null)]).distance_contract).toBeNull();
  });

  it('selects the contract of the tenant without IP address and user agent', () => {
    expect(
      workshopEstimateApprovalSelect('tenant-1').distance_contract,
    ).toEqual({
      where: { tenant_id: 'tenant-1' },
      select: {
        early_start_requested: true,
        withdrawal_ends_at: true,
        withdrawn_at: true,
      },
    });
  });
});
