import { vi, type Mocked } from 'vitest';
import { Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { AutosignConnection, SignatureRequest } from '@prisma/client';
import type {
  SignatureFolderObservation,
  SignatureProviderPort,
} from './signature-provider.port.js';

export const TENANT_ID = 'tenant-1';
export const CONNECTION_ID = 'conn-1';
export const REQUEST_ID = '0b9f7a1e-3c52-4d1e-8a64-1f2f6f0c9a11';

type Row = Record<string, unknown>;

const CREATED_AT = new Date('2026-12-18T10:00:00.000Z');

const REQUEST_DEFAULTS = {
  id: REQUEST_ID,
  tenant_id: TENANT_ID,
  site_id: 'site-1',
  legal_entity_id: 'le-1',
  provider: 'AUTOSIGN',
  connection_id: CONNECTION_ID,
  kind: 'WORKSHOP_ESTIMATE',
  workshop_estimate_version_id: 'ev-1',
  workshop_order_id: 'wo-1',
  customer_id: 'cust-1',
  privacy_template_version_id: null,
  channel: 'TABLET',
  target_client_id: null,
  recipient_email: null,
  status: 'PREPARING',
  cancel_reason: null,
  external_folder_id: REQUEST_ID,
  external_version_id: null,
  external_status: null,
  document_sha256: createHash('sha256')
    .update('%PDF-1.7 test document')
    .digest('hex'),
  signing_url_envelope: null,
  sent_at: null,
  last_observed_at: null,
  signed_at: null,
  signed_observed_at: null,
  signing_client_time: null,
  expired_at: null,
  cancelled_at: null,
  late_signature_at: null,
  integrity_alert_at: null,
  signee_name: null,
  signee_email: null,
  signing_location: null,
  signing_client_id: null,
  signing_client_name: null,
  signing_client_time_zone: null,
  signed_pdf_bucket: null,
  signed_pdf_key: null,
  signed_pdf_generation: null,
  signed_pdf_sha256: null,
  evidence_key: null,
  evidence_sha256: null,
  dispatch_attempts: 0,
  next_dispatch_at: CREATED_AT,
  last_error_code: null,
  last_error_type: null,
  last_ack_status: null,
  last_acked_at: null,
  remind_count: 0,
  last_reminded_at: null,
  client_request_key: null,
  last_refresh_requested_at: null,
  replaces_request_id: null,
  retain_until: null,
  legal_hold: false,
  row_version: 0,
  created_by_user_id: null,
  created_at: CREATED_AT,
  updated_at: CREATED_AT,
};

export function makeRequest(overrides: Partial<SignatureRequest> = {}) {
  return { ...REQUEST_DEFAULTS, ...overrides } as SignatureRequest;
}

export function makeConnection(overrides: Partial<AutosignConnection> = {}) {
  return {
    id: CONNECTION_ID,
    tenant_id: TENANT_ID,
    legal_entity_id: 'le-1',
    site_ids: [],
    base_url: 'https://autosign.example.test',
    api_user_id: 'acp',
    api_key_envelope: 'envelope',
    auth_scheme: 'BASIC',
    enabled: true,
    enabled_kinds: ['WORKSHOP_ESTIMATE'],
    max_total_document_megabytes: 10,
    default_client_id_by_site: {},
    initiator_name: null,
    initiator_address: null,
    last_sync_at: null,
    last_sync_outcome: null,
    paused_at: null,
    paused_reason: null,
    next_probe_at: null,
    consecutive_sync_failures: 0,
    probe_attempts: 0,
    retired_at: null,
    created_by_user_id: null,
    created_at: new Date('2026-12-01T00:00:00.000Z'),
    updated_at: new Date('2026-12-01T00:00:00.000Z'),
    ...overrides,
  } as AutosignConnection;
}

export function makeObservation(
  overrides: Partial<SignatureFolderObservation> = {},
): SignatureFolderObservation {
  return {
    folderId: REQUEST_ID,
    referenceId: 'KV-1',
    status: 'SIGNED',
    version: { id: 'v1', number: 1, time: '2026-12-18T10:00:01.000Z' },
    versions: [{ id: 'v1', number: 1, time: '2026-12-18T10:00:01.000Z' }],
    signingDetails: [
      {
        signatoryPartyId: 'customer',
        clientId: 'tablet-1',
        clientTime: '2026-12-18T10:05:00.000Z',
        clientTimeZoneId: 'Europe/Vienna',
        signee: 'Erika Mustermann',
        signatoryParty: 'customer',
        signingLocation: 'Wien',
        email: 'erika@example.test',
        emailConfirmation: null,
      },
    ],
    formFields: [],
    acknowledgement: null,
    actionType: null,
    ...overrides,
  };
}

/** The comparison operators the fake db knows; `undefined` when the condition holds none of them. */
function matchesOperator(value: unknown, c: Row): boolean | undefined {
  if ('not' in c) return value !== c.not;
  if ('lte' in c) return value instanceof Date && value <= (c.lte as Date);
  if ('lt' in c) return value instanceof Date && value < (c.lt as Date);
  if ('in' in c) return (c.in as unknown[]).includes(value);
  return undefined;
}

function matches(row: Row, where: Row | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([key, condition]) => {
    if (key === 'OR') {
      return (condition as Row[]).some((branch) => matches(row, branch));
    }
    const value = row[key];
    if (
      condition &&
      typeof condition === 'object' &&
      !(condition instanceof Date)
    ) {
      const result = matchesOperator(value, condition as Row);
      if (result !== undefined) return result;
    }
    return value === condition;
  });
}

function apply(row: Row, data: Row): void {
  for (const [key, value] of Object.entries(data)) {
    if (value && typeof value === 'object' && !(value instanceof Date)) {
      const op = value as Row;
      if ('increment' in op) {
        row[key] = (row[key] as number) + (op.increment as number);
        continue;
      }
      if ('decrement' in op) {
        row[key] = (row[key] as number) - (op.decrement as number);
        continue;
      }
    }
    row[key] = value;
  }
}

function copyOrNull(row: Row | undefined): Row | null {
  return row ? { ...row } : null;
}

function uniqueConflict(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
  });
}

type FakeState = {
  requests: Map<string, Row>;
  events: Row[];
  connections: Map<string, Row>;
  /** Domain effects a test handler wrote in a transaction (an approval or a consent event); no unique key on purpose. */
  effects: Row[];
};

function copyState(state: FakeState): FakeState {
  const copyMap = (map: Map<string, Row>) =>
    new Map([...map].map(([k, v]) => [k, { ...v }]));
  return {
    requests: copyMap(state.requests),
    events: state.events.map((e) => ({ ...e })),
    connections: copyMap(state.connections),
    effects: state.effects.map((e) => ({ ...e })),
  };
}

/** `findFirst` / `updateMany` over a keyed table; rows are copied on the way out like a database would. */
function keyedTable(rows: () => Map<string, Row>) {
  const find = (where?: Row) =>
    [...rows().values()].find((row) => matches(row, where));
  return {
    findFirst: (args: { where?: Row }) =>
      Promise.resolve(copyOrNull(find(args.where))),
    findFirstOrThrow: (args: { where?: Row }) => {
      const found = find(args.where);
      return found
        ? Promise.resolve({ ...found })
        : Promise.reject(new Error('not found'));
    },
    findMany: (args: { where?: Row; take?: number }) =>
      Promise.resolve(
        [...rows().values()]
          .filter((row) => matches(row, args.where))
          .slice(0, args.take ?? Infinity)
          .map((row) => ({ ...row })),
      ),
    updateMany: (args: { where: Row; data: Row }) => {
      const hit = [...rows().values()].filter((row) =>
        matches(row, args.where),
      );
      hit.forEach((row) => apply(row, args.data));
      return Promise.resolve({ count: hit.length });
    },
    create: (args: { data: Row }) => {
      rows().set(args.data.id as string, { ...args.data });
      return Promise.resolve({ ...args.data });
    },
  };
}

function eventTable(events: () => Row[]) {
  return {
    create: (args: { data: Row }) => {
      const d = args.data;
      const duplicate =
        d.observation_key != null &&
        events().some(
          (e) =>
            e.tenant_id === d.tenant_id &&
            e.signature_request_id === d.signature_request_id &&
            e.observation_key === d.observation_key,
        );
      if (duplicate) return Promise.reject(uniqueConflict());
      events().push({ ...d });
      return Promise.resolve({ ...d });
    },
    findFirst: (args: { where?: Row }) =>
      Promise.resolve(copyOrNull(events().find((e) => matches(e, args.where)))),
  };
}

/**
 * In-memory stand-in for the signature tables with the constraints the code relies on: the guarded update on
 * `(status, row_version)` and the unique observation key. Transactions run one after another and roll back fully
 * when the callback throws, like a database would.
 */
export function createFakeSignatureDb(
  initial: {
    requests?: SignatureRequest[];
    connections?: AutosignConnection[];
    /** Customers with a GDPR erasure audit row (AUT-2818). */
    erasedCustomerIds?: string[];
  } = {},
) {
  let state: FakeState = {
    requests: new Map((initial.requests ?? []).map((r) => [r.id, { ...r }])),
    events: [],
    connections: new Map(
      (initial.connections ?? []).map((c) => [c.id, { ...c }]),
    ),
    effects: [],
  };
  const delegates = {
    signatureRequest: keyedTable(() => state.requests),
    signatureRequestEvent: eventTable(() => state.events),
    autosignConnection: keyedTable(() => state.connections),
    auditLog: {
      findMany: () =>
        Promise.resolve(
          (initial.erasedCustomerIds ?? []).map((entity_id) => ({ entity_id })),
        ),
    },
    effect: {
      create: (args: { data: Row }) => {
        state.effects.push({ ...args.data });
        return Promise.resolve({ ...args.data });
      },
    },
  };
  let queue: Promise<unknown> = Promise.resolve();
  const prisma = {
    ...delegates,
    $transaction: <T>(fn: (tx: typeof delegates) => Promise<T>): Promise<T> => {
      const run = queue.then(async () => {
        const snapshot = copyState(state);
        try {
          return await fn(delegates);
        } catch (error) {
          state = snapshot;
          throw error;
        }
      });
      queue = run.catch(() => undefined);
      return run;
    },
  };
  return {
    prisma,
    get requests() {
      return state.requests;
    },
    get events() {
      return state.events;
    },
    get effects() {
      return state.effects;
    },
    request: (id = REQUEST_ID) => state.requests.get(id) as SignatureRequest,
  };
}

export function createFakeProvider(): Mocked<SignatureProviderPort> {
  return {
    createRequest: vi.fn(),
    pushToClient: vi.fn(),
    listClients: vi.fn(),
    fetchStatus: vi.fn(),
    listPendingAcknowledgement: vi.fn(),
    downloadSignedDocument: vi.fn(),
    acknowledge: vi.fn(),
  };
}

/** The clock all signature specs run on, so no assertion depends on the real date. */
export const NOW = new Date('2026-12-18T10:30:00.000Z');

/** Fakes `Date` only: promises, timers and `nextTick` keep running for real. */
export function freezeClock(now: Date = NOW): void {
  vi.useFakeTimers({
    now,
    toNotFake: [
      'hrtime',
      'nextTick',
      'performance',
      'queueMicrotask',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'requestIdleCallback',
      'cancelIdleCallback',
      'setImmediate',
      'clearImmediate',
      'setInterval',
      'clearInterval',
      'setTimeout',
      'clearTimeout',
    ],
  });
}

export const PDF_BYTES = Buffer.from('%PDF-1.7 test document');

export function createTransitionHarness(
  transitionsCtor: new (...args: never[]) => unknown,
) {
  const domainEvents = { appendInTx: vi.fn().mockResolvedValue(null) };
  const audit = {
    recordTenantMutation: vi.fn().mockResolvedValue(undefined),
  };
  const transitions = new (
    transitionsCtor as new (...args: unknown[]) => never
  )(domainEvents, audit, { getTraceId: () => 'trace-1' });
  return { transitions, domainEvents, audit };
}

/** Create-only object store with the 412 behaviour of `PdfStorage.publishImmutableObject`. */
export function createFakePdfStorage() {
  const objects = new Map<
    string,
    { body: Buffer; metadata: Record<string, string> }
  >();
  const sha = (body: Buffer) => createHash('sha256').update(body).digest('hex');
  return {
    objects,
    publishImmutableObject: vi.fn(
      (params: {
        key: string;
        body: Buffer;
        contentType: string;
        customMetadata: Record<string, string>;
      }) => {
        if (objects.has(params.key)) {
          return Promise.reject(
            Object.assign(new Error('exists'), { code: 412 }),
          );
        }
        objects.set(params.key, {
          body: params.body,
          metadata: params.customMetadata,
        });
        return Promise.resolve({
          bucket: 'bucket',
          key: params.key,
          generation: '1',
          sha256: sha(params.body),
          customMetadata: params.customMetadata,
        });
      },
    ),
    readImmutableObjectByKey: vi.fn(
      (params: {
        bucket: string;
        key: string;
        validateMetadata: (m: Record<string, string>) => boolean;
      }) => {
        const found = objects.get(params.key);
        if (!found || !params.validateMetadata(found.metadata)) {
          return Promise.reject(new Error('not adoptable'));
        }
        return Promise.resolve({
          bucket: params.bucket,
          key: params.key,
          generation: '1',
          sha256: sha(found.body),
          customMetadata: found.metadata,
          body: found.body,
        });
      },
    ),
  };
}

/** Captures everything the services log (what reaches Sentry via logger errors) as one string. */
export function captureLogs(): { text: () => string } {
  const spies = (['log', 'warn', 'error'] as const).map((level) =>
    vi.spyOn(Logger.prototype, level).mockImplementation(() => undefined),
  );
  return {
    text: () => JSON.stringify(spies.flatMap((spy) => spy.mock.calls)),
  };
}

export const FORBIDDEN_IN_LOGS = [
  'Mustermann',
  'erika@example.test',
  'Privacy~Consent',
  'env1:',
  'https://',
  'very-secret-token',
];
