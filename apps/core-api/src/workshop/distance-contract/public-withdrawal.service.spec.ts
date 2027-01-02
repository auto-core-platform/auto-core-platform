import { PublicEstimateApprovalRateLimiter } from '../public-estimate-approval/public-estimate-approval.rate-limit.js';
import { ESTIMATE_APPROVAL_TOKEN_DECISION_LIMIT } from '../public-estimate-approval/public-estimate-approval.constants.js';
import { PublicWithdrawalService } from './public-withdrawal.service.js';

const TOKEN = 'T'.repeat(43);
const ENDS = new Date('2027-01-18T23:00:00.000Z');
const NOW = new Date('2027-01-05T08:00:00.000Z');
const META = { ip: '203.0.113.7', userAgent: 'x'.repeat(600) };

type Row = {
  withdrawn_at: Date | null;
  withdrawal_receipt_skip_code: string | null;
};

const CUSTOMER = {
  id: 'customer-1',
  type: 'PRIVATE',
  first_name: 'Erika',
  last_name: 'Beispiel',
  email: 'erika@example.at',
  contact_email_ok: true,
  preferred_language: null,
};

function contract() {
  return {
    id: 'contract-1',
    withdrawn_at: null as Date | null,
    withdrawal_ends_at: ENDS,
    withdrawal_receipt_skip_code: null as string | null,
    workshop_order_id: 'order-1',
    approval: {
      workshop_estimate_version_id: 'version-1',
      version: {
        snapshot: {
          seller: { name: 'Werkstatt Muster GmbH' },
          order: { order_number: 'WO-7' },
          vehicle: { plate: 'G-123AB' },
        },
        sent_by_user_id: 'user-1',
        legal_entity_id: 'entity-1',
        estimate: { site_id: 'site-1', site: { timezone: 'Europe/Vienna' } },
      },
    },
    concluding_customer_id: 'customer-1',
    workshop_order: {
      customer_id: 'customer-1',
      service_advisor_id: null,
    },
  };
}

function build(
  options: {
    row?: ReturnType<typeof contract> | null;
    customer?: Partial<Record<keyof typeof CUSTOMER, unknown>>;
  } = {},
) {
  const row = options.row === undefined ? contract() : options.row;
  const updateMany = jest.fn(
    ({ data }: { data: Partial<Row> & Record<string, unknown> }) => {
      if (!row) return Promise.resolve({ count: 0 });
      if (data.withdrawn_at) {
        const open =
          !row.withdrawn_at && row.withdrawal_ends_at > data.withdrawn_at;
        if (!open) return Promise.resolve({ count: 0 });
      }
      Object.assign(row, data);
      return Promise.resolve({ count: 1 });
    },
  );
  const distance = {
    findFirst: jest.fn(() => Promise.resolve(row && { ...row })),
    updateMany,
  };
  const customer = {
    findFirst: jest
      .fn()
      .mockResolvedValue({ ...CUSTOMER, ...options.customer }),
  };
  const tx = {
    customer,
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'order-1' }]),
    workshopTask: { findMany: jest.fn().mockResolvedValue([]) },
    workshopOrder: {
      findFirstOrThrow: jest.fn().mockResolvedValue({ status: 'CANCELLED' }),
    },
    workshopDistanceContract: distance,
    tenant: {
      findFirst: jest.fn().mockResolvedValue({ default_locale: 'de' }),
    },
    employee: { findFirst: jest.fn().mockResolvedValue(null) },
    tenantMember: {
      findFirst: jest.fn().mockResolvedValue({ id: 'member-1' }),
    },
    staffTask: {
      create: jest.fn(({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve({
          id: 'task-1',
          status: 'OPEN',
          kind: 'GENERAL',
          priority: 'NORMAL',
          ...data,
        }),
      ),
    },
  };
  const prisma = {
    customer,
    workshopDistanceContract: distance,
    $transaction: jest.fn((run: (client: typeof tx) => unknown) => run(tx)),
  };
  const lookup = {
    findByTokenHash: jest
      .fn()
      .mockResolvedValue({ id: 'token-1', tenant_id: 'tenant-1' }),
  };
  const tenantContext = { setPublicEstimateApprovalTenant: jest.fn() };
  const audit = {
    recordTenantMutation: jest.fn().mockResolvedValue(undefined),
  };
  const outbox = {
    enqueueInTx: jest
      .fn()
      .mockResolvedValue({ blocked: false, id: 'outbox-1', created: true }),
  };
  const wakeUps = { enqueueWakeUp: jest.fn().mockResolvedValue(undefined) };
  const realtime = { emitVersion: jest.fn().mockResolvedValue(undefined) };
  const service = new PublicWithdrawalService(
    lookup as never,
    tenantContext as never,
    prisma as never,
    new PublicEstimateApprovalRateLimiter(),
    audit as never,
    outbox as never,
    wakeUps as never,
    realtime as never,
  );
  return {
    service,
    row,
    tx,
    lookup,
    tenantContext,
    audit,
    outbox,
    wakeUps,
    realtime,
    distance,
    customer,
  };
}

describe('PublicWithdrawalService (AUT-4239)', () => {
  it('shows an open period in the tenant of the link', async () => {
    const { service, tenantContext, distance } = build();

    await expect(service.status(TOKEN, NOW)).resolves.toEqual({
      withdrawal: {
        ends_at: ENDS.toISOString(),
        open: true,
        withdrawn_at: null,
        receipt_email: false,
        order_number: 'WO-7',
        plate: 'G-123AB',
        customer_name: 'Erika Beispiel',
        receipt_address: 'e***@example.at',
      },
    });
    expect(tenantContext.setPublicEstimateApprovalTenant).toHaveBeenCalledWith(
      'tenant-1',
    );
    expect(distance.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          approval: { approval_token_id: 'token-1' },
        },
      }),
    );
  });

  it('acts on the current order when staff revoked the decision of this link', async () => {
    const { service, distance } = build();
    const revoked = contract();
    const revokedRow = {
      ...revoked,
      approval: { ...revoked.approval, revoked_at: NOW },
    };
    distance.findFirst.mockResolvedValueOnce(revokedRow);

    await service.status(TOKEN, NOW);

    expect(distance.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          approval: {
            workshop_estimate_version_id: 'version-1',
            revoked_at: null,
          },
        },
      }),
    );
  });

  it('is open one millisecond before the end', async () => {
    const { service } = build();

    const status = await service.status(TOKEN, new Date(ENDS.getTime() - 1));

    expect(status.withdrawal?.open).toBe(true);
  });

  it('says nothing about the order from the end of the period', async () => {
    const { service } = build();

    await expect(service.status(TOKEN, ENDS)).resolves.toEqual({
      withdrawal: null,
    });
  });

  it('answers null for a link without a distance contract, and 404 on a withdrawal from it', async () => {
    const { service, outbox } = build({ row: null });

    await expect(service.status(TOKEN, NOW)).resolves.toEqual({
      withdrawal: null,
    });
    await expect(service.withdraw(TOKEN, META, NOW)).rejects.toMatchObject({
      status: 404,
      response: { code: 'ESTIMATE_WITHDRAWAL_NOT_AVAILABLE' },
    });
    expect(outbox.enqueueInTx).not.toHaveBeenCalled();
  });

  it('records the withdrawal once with receipt mail, task and audit, also on a closed order', async () => {
    const { service, distance, outbox, wakeUps, tx, audit, realtime } = build();

    const result = await service.withdraw(TOKEN, META, NOW);

    expect(result.withdrawal).toMatchObject({
      open: false,
      withdrawn_at: NOW.toISOString(),
      receipt_email: true,
    });
    expect(distance.updateMany).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        id: 'contract-1',
        withdrawn_at: null,
        withdrawal_ends_at: { gt: NOW },
      },
      data: {
        withdrawn_at: NOW,
        withdrawal_ip_address: '203.0.113.7',
        withdrawal_user_agent: 'x'.repeat(512),
      },
    });
    const [, mail] = outbox.enqueueInTx.mock.calls[0];
    expect(mail).toMatchObject({
      tenantId: 'tenant-1',
      eventType: 'CUSTOMER_WITHDRAWAL_RECEIPT',
      occurrenceId: 'contract-1',
      recipientKey: 'customer:customer-1',
      workshopOrderId: 'order-1',
      controllerLegalEntityId: 'entity-1',
    });
    expect(mail.email.recipientEmail).toBe('erika@example.at');
    expect(mail.email.text).toContain('WO-7, G-123AB');
    expect(mail.email.text).toContain('05.01.2027, 09:00 Uhr');
    expect(wakeUps.enqueueWakeUp).toHaveBeenCalledTimes(1);
    expect(tx.staffTask.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tenant_id: 'tenant-1',
        site_id: 'site-1',
        workshop_order_id: 'order-1',
        customer_id: 'customer-1',
        text: 'Widerruf zum Auftrag WO-7.',
        assignee_member_id: 'member-1',
        unread_member_ids: ['member-1'],
      }),
    });
    expect(audit.recordTenantMutation).toHaveBeenCalledTimes(2);
    expect(realtime.emitVersion).toHaveBeenCalledWith('tenant-1', 'version-1');
  });

  it('answers a repeated withdrawal with the first receipt and records nothing new', async () => {
    const { service, outbox, tx, audit } = build();
    await service.withdraw(TOKEN, META, NOW);

    const again = await service.withdraw(
      TOKEN,
      META,
      new Date('2027-02-01T08:00:00.000Z'),
    );

    expect(again.withdrawal?.withdrawn_at).toBe(NOW.toISOString());
    expect(outbox.enqueueInTx).toHaveBeenCalledTimes(1);
    expect(tx.staffTask.create).toHaveBeenCalledTimes(1);
    expect(audit.recordTenantMutation).toHaveBeenCalledTimes(2);
  });

  it('answers 410 from the end of the period and records nothing', async () => {
    const { service, outbox, tx } = build();

    await expect(service.withdraw(TOKEN, META, ENDS)).rejects.toMatchObject({
      status: 410,
      response: { code: 'ESTIMATE_WITHDRAWAL_PERIOD_ENDED' },
    });
    expect(outbox.enqueueInTx).not.toHaveBeenCalled();
    expect(tx.staffTask.create).not.toHaveBeenCalled();
  });

  it.each([
    [
      'without a confirmed address',
      { contact_email_ok: false },
      'READY_EMAIL_NOT_CONFIRMED',
    ],
    ['with a blocked consent', {}, 'CONSENT_BLOCKED'],
  ])(
    'records a withdrawal %s, keeps the reason and tells the workshop',
    async (_name, customer, code) => {
      const row = contract();
      const { service, outbox, wakeUps, tx } = build({ row, customer });
      outbox.enqueueInTx.mockResolvedValue({
        blocked: true,
        reason: 'CONSENT_BLOCKED',
      });

      const result = await service.withdraw(TOKEN, META, NOW);

      expect(result.withdrawal).toMatchObject({
        withdrawn_at: NOW.toISOString(),
        receipt_email: false,
      });
      expect(row.withdrawal_receipt_skip_code).toBe(code);
      expect(wakeUps.enqueueWakeUp).not.toHaveBeenCalled();
      expect(tx.staffTask.create.mock.calls[0][0].data.text).toBe(
        'Widerruf zum Auftrag WO-7. Keine Eingangsbestätigung per E-Mail, bitte selbst bestätigen.',
      );
    },
  );

  it('sends name and receipt to the customer who concluded, not to a later approver', async () => {
    const { service, customer, outbox } = build();

    await service.withdraw(TOKEN, META, NOW);

    expect(customer.findFirst).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', id: 'customer-1' },
    });
    expect(outbox.enqueueInTx.mock.calls[0][1].recipientKey).toBe(
      'customer:customer-1',
    );
  });

  it('answers a repeat long after the period with nothing about the order', async () => {
    const row = contract();
    const { service, outbox } = build({ row });
    await service.withdraw(TOKEN, META, NOW);
    const later = new Date(ENDS.getTime() + 31 * 24 * 60 * 60 * 1000);

    await expect(service.withdraw(TOKEN, META, later)).resolves.toEqual({
      withdrawal: null,
    });
    expect(outbox.enqueueInTx).toHaveBeenCalledTimes(1);
  });

  it('files the task for the owners in the tenant language when nobody is assignable', async () => {
    const { service, tx } = build();
    tx.tenant.findFirst.mockResolvedValue({ default_locale: 'en' });
    tx.tenantMember.findFirst.mockResolvedValue(null);

    await service.withdraw(TOKEN, META, NOW);

    const { data } = tx.staffTask.create.mock.calls[0][0];
    expect(data).toMatchObject({
      text: 'Withdrawal from order WO-7.',
      assignee_role: 'OWNER',
    });
    expect(data).not.toHaveProperty('assignee_member_id');
  });

  it.each(['status', 'withdraw'] as const)(
    'answers 404 on %s for an unknown or malformed token',
    async (method) => {
      const { service, lookup } = build();
      lookup.findByTokenHash.mockResolvedValue(null);
      const call = (token: string) =>
        method === 'status'
          ? service.status(token, NOW)
          : service.withdraw(token, META, NOW);

      await expect(call(TOKEN)).rejects.toMatchObject({
        status: 404,
        response: { code: 'ESTIMATE_APPROVAL_NOT_FOUND' },
      });
      lookup.findByTokenHash.mockClear();
      await expect(call('short')).rejects.toMatchObject({ status: 404 });
      expect(lookup.findByTokenHash).not.toHaveBeenCalled();
    },
  );

  it('limits the withdrawal attempts of one link', async () => {
    const { service } = build();
    for (let i = 0; i < ESTIMATE_APPROVAL_TOKEN_DECISION_LIMIT; i += 1) {
      await service.withdraw(TOKEN, META, NOW);
    }

    await expect(service.withdraw(TOKEN, META, NOW)).rejects.toMatchObject({
      status: 429,
    });
    // Reading has its own budget.
    await expect(service.status(TOKEN, NOW)).resolves.toBeDefined();
  });
});
