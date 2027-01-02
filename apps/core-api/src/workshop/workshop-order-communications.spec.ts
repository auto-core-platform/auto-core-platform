import { describe, expect, it } from 'vitest';
import type {
  EstimateApprovalChannel,
  EstimateApprovalDecision,
  NotificationOutboxStatus,
} from '@prisma/client';
import type { WorkshopCommunicationStatus } from './dto/workshop-order-communications.dto.js';
import {
  buildCustomerWaitingTriageCandidates,
  buildWorkshopOrderCommunications,
  type EstimateApprovalRecord,
  type EstimateEmailRecord,
  type OverrunRecord,
  WORKSHOP_COMMUNICATIONS_LIMIT,
} from './workshop-order-communications.js';

describe('buildWorkshopOrderCommunications for overrun records', () => {
  const VERSION_1 = 'version-1';
  const versionNumbers = new Map([[VERSION_1, 1]]);

  const overrun = (overrides: Partial<OverrunRecord> = {}): OverrunRecord => ({
    id: 'overrun-a',
    workshop_estimate_version_id: VERSION_1,
    detected_at: new Date('2026-10-12T08:00:00.000Z'),
    notified_at: null,
    notified_channel: null,
    ...overrides,
  });

  it('shows a detection with no channel, and the version it is about', () => {
    const [entry] = buildWorkshopOrderCommunications({
      emails: [],
      readyEmails: [],
      approvals: [],
      overrunRecords: [overrun()],
      versionNumbers,
    });

    expect(entry).toEqual({
      id: 'overrun-a',
      kind: 'OVERRUN_DETECTED',
      channel: null,
      version: 1,
      occurred_at: '2026-10-12T08:00:00.000Z',
      status: null,
      decision: null,
      actor_name: null,
    });
  });

  it('adds the customer notice after the detection, newest first, with its channel', () => {
    const entries = buildWorkshopOrderCommunications({
      emails: [],
      readyEmails: [],
      approvals: [],
      overrunRecords: [
        overrun({
          notified_at: new Date('2026-10-13T09:00:00.000Z'),
          notified_channel: 'PHONE',
        }),
      ],
      versionNumbers,
    });

    expect(entries.map((entry) => [entry.kind, entry.channel])).toEqual([
      ['OVERRUN_NOTIFICATION', 'PHONE'],
      ['OVERRUN_DETECTED', null],
    ]);
  });

  it('places overrun entries among the emails and decisions by their time', () => {
    const entries = buildWorkshopOrderCommunications({
      emails: [
        {
          id: 'outbox-a',
          status: 'ACCEPTED',
          createdAt: new Date('2026-10-10T08:00:00.000Z'),
          source_entity_id: VERSION_1,
        },
      ],
      readyEmails: [],
      approvals: [
        {
          id: 'approval-a',
          workshop_estimate_version_id: VERSION_1,
          channel: 'PHONE',
          decision: 'APPROVED',
          decided_at: new Date('2026-10-11T09:30:00.000Z'),
        },
      ],
      overrunRecords: [overrun()],
      versionNumbers,
    });

    expect(entries.map((entry) => entry.kind)).toEqual([
      'OVERRUN_DETECTED',
      'ESTIMATE_APPROVAL',
      'ESTIMATE_EMAIL',
    ]);
  });

  it('leaves the version blank when the overrun refers to a version the order does not list', () => {
    const [entry] = buildWorkshopOrderCommunications({
      emails: [],
      readyEmails: [],
      approvals: [],
      overrunRecords: [overrun({ workshop_estimate_version_id: 'unknown' })],
      versionNumbers,
    });

    expect(entry.version).toBeNull();
  });
});

describe('buildWorkshopOrderCommunications', () => {
  const VERSION_1 = 'version-1';
  const VERSION_2 = 'version-2';
  const versionNumbers = new Map([
    [VERSION_1, 1],
    [VERSION_2, 2],
  ]);

  const email = (
    overrides: Partial<EstimateEmailRecord> = {},
  ): EstimateEmailRecord => ({
    id: 'outbox-a',
    status: 'ACCEPTED',
    createdAt: new Date('2026-10-10T08:00:00.000Z'),
    source_entity_id: VERSION_1,
    ...overrides,
  });

  const approval = (
    overrides: Partial<EstimateApprovalRecord> = {},
  ): EstimateApprovalRecord => ({
    id: 'approval-a',
    workshop_estimate_version_id: VERSION_1,
    channel: 'LINK',
    decision: 'APPROVED',
    decided_at: new Date('2026-10-11T09:30:00.000Z'),
    ...overrides,
  });

  const build = (
    emails: EstimateEmailRecord[] = [],
    approvals: EstimateApprovalRecord[] = [],
  ) =>
    buildWorkshopOrderCommunications({
      emails,
      readyEmails: [],
      approvals,
      versionNumbers,
    });

  it('returns an empty list for an order with no estimate mail and no decision', () => {
    expect(build()).toEqual([]);
  });

  it('puts estimate emails and decisions in one list, newest first', () => {
    const result = build(
      [
        email({ id: 'outbox-a', createdAt: new Date('2026-10-10T08:00:00Z') }),
        email({
          id: 'outbox-b',
          status: 'PENDING',
          source_entity_id: VERSION_2,
          createdAt: new Date('2026-10-12T07:00:00Z'),
        }),
      ],
      [approval({ decided_at: new Date('2026-10-11T09:30:00Z') })],
    );

    expect(result.map((entry) => entry.id)).toEqual([
      'outbox-b',
      'approval-a',
      'outbox-a',
    ]);
  });

  it.each<[NotificationOutboxStatus, WorkshopCommunicationStatus]>([
    ['PENDING', 'QUEUED'],
    ['SENDING', 'QUEUED'],
    ['ACCEPTED', 'SENT'],
    ['FAILED', 'FAILED'],
    ['SUPPRESSED', 'SUPPRESSED'],
  ])('shows an email in %s state as %s', (status, expected) => {
    const [entry] = build([email({ status })]);

    expect(entry).toMatchObject({
      kind: 'ESTIMATE_EMAIL',
      channel: 'EMAIL',
      status: expected,
      decision: null,
    });
  });

  it('shows a customer decision with its channel and version, and no email state', () => {
    const [entry] = build(
      [],
      [
        approval({
          channel: 'ADVISOR_RECORDED',
          decision: 'DECLINED',
          workshop_estimate_version_id: VERSION_2,
          decided_at: new Date('2026-10-11T09:30:00.000Z'),
        }),
      ],
    );

    expect(entry).toEqual({
      id: 'approval-a',
      kind: 'ESTIMATE_APPROVAL',
      channel: 'ADVISOR_RECORDED',
      version: 2,
      occurred_at: '2026-10-11T09:30:00.000Z',
      status: null,
      decision: 'DECLINED',
      actor_name: null,
    });
  });

  it('reads the version number of the version each entry is about, or null when it is unknown', () => {
    const result = build(
      [
        email({ id: 'outbox-v2', source_entity_id: VERSION_2 }),
        email({ id: 'outbox-gone', source_entity_id: 'deleted-version' }),
        email({ id: 'outbox-none', source_entity_id: null }),
      ],
      [approval({ workshop_estimate_version_id: VERSION_1 })],
    );

    const versionOf = (id: string) =>
      result.find((entry) => entry.id === id)?.version;
    expect(versionOf('outbox-v2')).toBe(2);
    expect(versionOf('outbox-gone')).toBeNull();
    expect(versionOf('outbox-none')).toBeNull();
    expect(versionOf('approval-a')).toBe(1);
  });

  it('carries no address, body, subject or typed name, even when the row it is built from holds them', () => {
    const rawEmail = {
      ...email(),
      recipient_email: 'kunde@example.test',
      subject: 'Ihr Kostenvoranschlag',
      body: 'Sehr geehrte Damen und Herren, anbei Ihr Angebot.',
    } as EstimateEmailRecord;
    const rawApproval = {
      ...approval(),
      recipient_email: 'kunde@example.test',
      typed_full_name: 'Max Mustermann',
      ip_address: '203.0.113.7',
      user_agent: 'Mozilla/5.0',
    } as EstimateApprovalRecord;

    const result = build([rawEmail], [rawApproval]);
    const serialized = JSON.stringify(result);

    expect(serialized).not.toContain('kunde@example.test');
    expect(serialized).not.toContain('Max Mustermann');
    expect(serialized).not.toContain('203.0.113.7');
    expect(serialized).not.toContain('Mozilla');
    expect(serialized).not.toContain('Sehr geehrte');
    expect(Object.keys(result[0]).sort()).toEqual([
      'actor_name',
      'channel',
      'decision',
      'id',
      'kind',
      'occurred_at',
      'status',
      'version',
    ]);
  });

  it(`returns at most ${WORKSHOP_COMMUNICATIONS_LIMIT} entries, keeping the newest`, () => {
    const emails = Array.from(
      { length: WORKSHOP_COMMUNICATIONS_LIMIT + 5 },
      (_, index) =>
        email({
          id: `outbox-${index}`,
          createdAt: new Date(Date.UTC(2026, 9, 1) + index * 60_000),
        }),
    );

    const result = build(emails);

    expect(result).toHaveLength(WORKSHOP_COMMUNICATIONS_LIMIT);
    expect(result[0].id).toBe(`outbox-${WORKSHOP_COMMUNICATIONS_LIMIT + 4}`);
    expect(result[result.length - 1].id).toBe('outbox-5');
  });

  it('orders two entries at the same instant by id, so two reads return the same order', () => {
    const at = new Date('2026-10-12T07:00:00.000Z');

    const result = build([
      email({ id: 'outbox-a', createdAt: at }),
      email({ id: 'outbox-b', createdAt: at }),
    ]);

    expect(result.map((entry) => entry.id)).toEqual(['outbox-b', 'outbox-a']);
  });

  it.each<[EstimateApprovalChannel, EstimateApprovalDecision]>([
    ['LINK', 'APPROVED'],
    ['LINK', 'DECLINED'],
    ['ADVISOR_RECORDED', 'APPROVED'],
  ])(
    'maps a %s %s decision to its own kind and channel',
    (channel, decision) => {
      const [entry] = build([], [approval({ channel, decision })]);

      expect(entry).toMatchObject({
        kind: 'ESTIMATE_APPROVAL',
        channel,
        decision,
        status: null,
      });
    },
  );

  it('names the customer who confirmed in person, and only for that channel', () => {
    const entries = buildWorkshopOrderCommunications({
      emails: [],
      readyEmails: [],
      approvals: [
        {
          id: 'approval-p',
          workshop_estimate_version_id: VERSION_1,
          channel: 'IN_PERSON',
          decision: 'APPROVED',
          decided_at: new Date('2026-10-11T09:30:00.000Z'),
          typed_full_name: 'Maria Muster',
        },
        {
          id: 'approval-l',
          workshop_estimate_version_id: VERSION_1,
          channel: 'LINK',
          decision: 'APPROVED',
          decided_at: new Date('2026-10-11T08:30:00.000Z'),
          typed_full_name: 'Link Kunde',
        },
      ],
      overrunRecords: [],
      versionNumbers,
    });
    expect(entries.map((entry) => entry.customer_name)).toEqual([
      'Maria Muster',
      undefined,
    ]);
  });
});

describe('buildWorkshopOrderCommunications for sent versions (AUT-1922)', () => {
  const versionNumbers = new Map([
    ['v1', 1],
    ['v2', 2],
  ]);
  const sent = (
    id: string,
    version: number,
    actor: string | null,
    channel: 'EMAIL' | 'IN_PERSON' | null = 'IN_PERSON',
  ) => ({
    id,
    version,
    sent_at: new Date('2026-12-06T07:16:00.000Z'),
    sent_channel: channel,
    actor_name: actor,
  });

  it('records a send without email as a handover with time, version and sender', () => {
    const [entry] = buildWorkshopOrderCommunications({
      sentVersions: [sent('v2', 2, 'Anna Berger')],
      emails: [],
      readyEmails: [],
      approvals: [],
      versionNumbers,
    });

    expect(entry).toEqual({
      id: 'v2',
      kind: 'ESTIMATE_HANDOVER',
      channel: null,
      version: 2,
      occurred_at: '2026-12-06T07:16:00.000Z',
      status: null,
      decision: null,
      actor_name: 'Anna Berger',
    });
  });

  it('keeps a handover without a known sender and skips versions that have an email entry', () => {
    const result = buildWorkshopOrderCommunications({
      sentVersions: [
        sent('v1', 1, null, null),
        sent('v2', 2, 'Anna Berger', null),
      ],
      emails: [
        {
          id: 'outbox-a',
          status: 'ACCEPTED',
          createdAt: new Date('2026-12-07T07:16:00.000Z'),
          source_entity_id: 'v2',
        },
      ],
      readyEmails: [],
      approvals: [],
      versionNumbers,
    });

    expect(result.map((entry) => [entry.kind, entry.version])).toEqual([
      ['ESTIMATE_EMAIL', 2],
      ['ESTIMATE_HANDOVER', 1],
    ]);
    expect(result[1].actor_name).toBeNull();
  });

  it('shows no handover for an email send whose email was blocked and has no outbox row', () => {
    const result = buildWorkshopOrderCommunications({
      sentVersions: [sent('v2', 2, 'Anna Berger', 'EMAIL')],
      emails: [],
      readyEmails: [],
      approvals: [],
      versionNumbers,
    });

    expect(result).toEqual([]);
  });
});

describe('buildCustomerWaitingTriageCandidates', () => {
  it('maps waiting tasks and KVA rows to deterministic triage payloads', () => {
    const created = new Date('2026-01-05T10:00:00.000Z');
    const rows = buildCustomerWaitingTriageCandidates([
      {
        entity_id: 'task-1',
        site_id: 'site-1',
        workshop_order_id: 'wo-1',
        source: 'WORKSHOP_TASK_WAITING_CUSTOMER',
        created_at: created,
        due_at: null,
      },
      {
        entity_id: 'est-1',
        site_id: 'site-1',
        workshop_order_id: 'wo-2',
        source: 'ESTIMATE_AWAITING_CUSTOMER_RESPONSE',
        created_at: created,
        due_at: null,
      },
    ]);

    expect(rows).toEqual([
      {
        kind: 'CUSTOMER_WAITING',
        entity_id: 'task-1',
        site_id: 'site-1',
        reason: 'WORKSHOP_TASK_WAITING_CUSTOMER',
        created_at: created,
        due_at: null,
        record_link: '/workshop/orders/wo-1',
        allowed_action: 'OPEN_RECORD',
      },
      {
        kind: 'CUSTOMER_WAITING',
        entity_id: 'est-1',
        site_id: 'site-1',
        reason: 'ESTIMATE_AWAITING_CUSTOMER_RESPONSE',
        created_at: created,
        due_at: null,
        record_link: '/workshop/orders/wo-2',
        allowed_action: 'OPEN_RECORD',
      },
    ]);
  });
});

describe('buildWorkshopOrderCommunications for phone ready notices (AUT-2028)', () => {
  it('shows who told the customer by phone and when', () => {
    const [entry] = buildWorkshopOrderCommunications({
      emails: [],
      readyEmails: [],
      readyPhones: [
        {
          id: 'audit-1',
          occurred_at: new Date('2026-10-13T09:30:00.000Z'),
          actor_name: 'Anna Berger',
        },
      ],
      approvals: [],
      versionNumbers: new Map(),
    });

    expect(entry).toEqual({
      id: 'audit-1',
      kind: 'READY_PHONE',
      channel: 'PHONE',
      version: null,
      occurred_at: '2026-10-13T09:30:00.000Z',
      status: null,
      decision: null,
      actor_name: 'Anna Berger',
    });
  });
});

describe('buildWorkshopOrderCommunications for moved appointments (AUT-2078)', () => {
  it('lists the email, the phone call and the not-needed decision of a moved appointment', () => {
    const entries = buildWorkshopOrderCommunications({
      emails: [],
      readyEmails: [],
      rescheduleEmails: [
        {
          id: 'outbox-1',
          status: 'PENDING',
          createdAt: new Date('2026-12-07T09:00:00.000Z'),
        },
      ],
      rescheduleDecisions: [
        {
          id: 'audit-1',
          occurred_at: new Date('2026-12-07T10:00:00.000Z'),
          actor_name: 'Anna Berger',
          decision: 'PHONE',
        },
        {
          id: 'audit-2',
          occurred_at: new Date('2026-12-07T11:00:00.000Z'),
          actor_name: null,
          decision: 'NOT_NEEDED',
        },
      ],
      approvals: [],
      versionNumbers: new Map(),
    });

    expect(
      entries.map((entry) => [entry.kind, entry.channel, entry.status]),
    ).toEqual([
      ['RESCHEDULE_NOT_NEEDED', null, null],
      ['RESCHEDULE_PHONE', 'PHONE', null],
      ['RESCHEDULE_EMAIL', 'EMAIL', 'QUEUED'],
    ]);
    expect(entries[1].actor_name).toBe('Anna Berger');
  });
});

describe('buildWorkshopOrderCommunications for appointment confirmations', () => {
  it('lists the confirmation mail with its delivery status', () => {
    const [entry] = buildWorkshopOrderCommunications({
      emails: [],
      readyEmails: [],
      appointmentEmails: [
        {
          id: 'appt-1',
          status: 'ACCEPTED',
          createdAt: new Date('2026-12-09T08:00:00.000Z'),
        },
      ],
      approvals: [],
      versionNumbers: new Map(),
    });
    expect(entry).toMatchObject({
      id: 'appt-1',
      kind: 'APPOINTMENT_CONFIRMATION_EMAIL',
      channel: 'EMAIL',
      status: 'SENT',
    });
  });
});

describe('buildWorkshopOrderCommunications approval confirmations (AUT-3882)', () => {
  it('lists the confirmation mail and the skipped one with their version', () => {
    const entries = buildWorkshopOrderCommunications({
      emails: [],
      readyEmails: [],
      approvals: [],
      confirmations: [
        {
          id: 'outbox-1',
          status: 'ACCEPTED',
          occurred_at: new Date('2026-10-20T10:00:00.000Z'),
          version_id: 'version-1',
        },
        {
          id: 'audit-1',
          status: null,
          occurred_at: new Date('2026-10-19T10:00:00.000Z'),
          version_id: null,
        },
      ],
      versionNumbers: new Map([['version-1', 2]]),
    });

    expect(entries).toEqual([
      expect.objectContaining({
        kind: 'ESTIMATE_CONFIRMATION_EMAIL',
        channel: 'EMAIL',
        status: 'SENT',
        version: 2,
      }),
      expect.objectContaining({
        kind: 'ESTIMATE_CONFIRMATION_SKIPPED',
        channel: null,
        status: null,
        version: null,
      }),
    ]);
  });
});
