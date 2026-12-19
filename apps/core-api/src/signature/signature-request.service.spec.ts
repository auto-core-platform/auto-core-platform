import { NotFoundException } from '@nestjs/common';
import { SignatureRequestService } from './signature-request.service.js';
import { SignatureTransitionService } from './signature-transition.service.js';
import {
  CONNECTION_ID,
  NOW,
  REQUEST_ID,
  TENANT_ID,
  createFakeSignatureDb,
  createTransitionHarness,
  freezeClock,
  makeRequest,
} from './signature.spec.support.js';

function setup(request?: Parameters<typeof makeRequest>[0]) {
  const db = createFakeSignatureDb({
    requests: request ? [makeRequest(request)] : [],
  });
  const { transitions, domainEvents } = createTransitionHarness(
    SignatureTransitionService,
  );
  const tasks = { enqueue: jest.fn().mockResolvedValue(true) };
  const service = new SignatureRequestService(
    db.prisma as never,
    transitions,
    tasks as never,
  );
  return { db, domainEvents, tasks, service };
}

const input = {
  tenantId: TENANT_ID,
  siteId: 'site-1',
  legalEntityId: 'le-1',
  connectionId: CONNECTION_ID,
  kind: 'WORKSHOP_ESTIMATE' as const,
  workshopEstimateVersionId: 'ev-1',
  customerId: 'cust-1',
  channel: 'TABLET' as const,
  documentSha256: 'a'.repeat(64),
};

describe('SignatureRequestService', () => {
  beforeEach(() => freezeClock());
  afterEach(() => jest.useRealTimers());

  it('creates a PREPARING request whose folder id is its lower-case UUID, then wakes the dispatch', async () => {
    const { db, tasks, service } = setup();
    const created = await service.create(input);
    expect(created.status).toBe('PREPARING');
    expect(created.external_folder_id).toBe(created.id);
    expect(created.id).toBe(created.id.toLowerCase());
    expect(created.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(db.events.map((e) => e.type)).toEqual(['CREATED']);
    expect(tasks.enqueue).toHaveBeenCalledWith({
      signatureRequestId: created.id,
      tenantId: TENANT_ID,
    });
  });

  it('a failed enqueue does not fail the creation (the sync re-enqueues)', async () => {
    const { tasks, service } = setup();
    tasks.enqueue.mockRejectedValue(new Error('queue down'));
    await expect(service.create(input)).resolves.toMatchObject({
      status: 'PREPARING',
    });
  });

  it('withdraw is an ACP-only transition to CANCELLED / WITHDRAWN and erases the signing URL', async () => {
    const { db, domainEvents, service } = setup({
      status: 'SENT',
      signing_url_envelope: 'env1:x',
    });
    await service.withdraw(REQUEST_ID, 'user-1', TENANT_ID);
    expect(db.request()).toMatchObject({
      status: 'CANCELLED',
      cancel_reason: 'WITHDRAWN',
      cancelled_at: NOW,
      signing_url_envelope: null,
    });
    expect(db.events.at(-1)).toMatchObject({
      type: 'CANCELLED',
      from_status: 'SENT',
      to_status: 'CANCELLED',
      actor_user_id: 'user-1',
    });
    expect(domainEvents.appendInTx).toHaveBeenCalledTimes(1);
  });

  it('a terminal request never changes', async () => {
    const { db, domainEvents, service } = setup({ status: 'SIGNED' });
    await service.withdraw(REQUEST_ID, 'user-1', TENANT_ID);
    expect(db.request().status).toBe('SIGNED');
    expect(domainEvents.appendInTx).not.toHaveBeenCalled();
  });

  it('replace cancels the old request and creates a new one with a new folder', async () => {
    const { db, tasks, service } = setup({ status: 'SENT' });
    const replacement = await service.replace(REQUEST_ID, 'user-1', TENANT_ID, {
      channel: 'LINK_HANDOUT',
    });
    expect(db.request().status).toBe('CANCELLED');
    expect(db.request().cancel_reason).toBe('REPLACED');
    expect(replacement.id).not.toBe(REQUEST_ID);
    expect(replacement.external_folder_id).toBe(replacement.id);
    expect(replacement.channel).toBe('LINK_HANDOUT');
    expect(replacement.status).toBe('PREPARING');
    expect(tasks.enqueue).toHaveBeenCalledTimes(1);
  });

  it('answers 404 for a request of another tenant', async () => {
    const { service } = setup({ status: 'SENT' });
    await expect(
      service.withdraw(REQUEST_ID, 'user-1', 'other-tenant'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('SignatureRequestService.retryFailed', () => {
  const connectionId = 'conn-1';

  function setupRetry(status: 'FAILED' | 'SENT' = 'FAILED') {
    const db = createFakeSignatureDb({
      requests: [makeRequest({ status, last_error_type: 'PROVIDER_REJECTED' })],
    });
    const { transitions } = createTransitionHarness(SignatureTransitionService);
    const tasks = { enqueue: jest.fn().mockResolvedValue(true) };
    const service = new SignatureRequestService(
      db.prisma as never,
      transitions,
      tasks as never,
    );
    return { db, tasks, service };
  }

  it('WHEN a failed request is retried THEN a new request is created and the old one stays FAILED', async () => {
    const { db, tasks, service } = setupRetry();
    const created = await service.retryFailed(
      REQUEST_ID,
      connectionId,
      'user-1',
      TENANT_ID,
    );
    expect(created.id).not.toBe(REQUEST_ID);
    expect(created).toMatchObject({
      status: 'PREPARING',
      replaces_request_id: REQUEST_ID,
      created_by_user_id: 'user-1',
    });
    expect(db.request(REQUEST_ID).status).toBe('FAILED');
    expect(tasks.enqueue).toHaveBeenCalledWith({
      signatureRequestId: created.id,
      tenantId: TENANT_ID,
    });
  });

  it('a second click returns the first replacement and creates no third request', async () => {
    const { db, service } = setupRetry();
    const first = await service.retryFailed(
      REQUEST_ID,
      connectionId,
      'u',
      TENANT_ID,
    );
    const second = await service.retryFailed(
      REQUEST_ID,
      connectionId,
      'u',
      TENANT_ID,
    );
    expect(second.id).toBe(first.id);
    expect(db.requests.size).toBe(2);
  });

  it('only a failed request of that connection can be retried', async () => {
    const open = setupRetry('SENT');
    await expect(
      open.service.retryFailed(REQUEST_ID, connectionId, 'u', TENANT_ID),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'SIGNATURE_REQUEST_NOT_FAILED' },
    });
    const foreign = setupRetry();
    await expect(
      foreign.service.retryFailed(REQUEST_ID, 'other-conn', 'u', TENANT_ID),
    ).rejects.toMatchObject({ status: 404 });
  });
});
