import { describe, expect, it, vi } from 'vitest';
import { SignatureRequestService } from '../signature/signature-request.service.js';
import { SignatureSubjectHandlerRegistry } from '../signature/signature-subject-handler.js';
import { SignatureTransitionService } from '../signature/signature-transition.service.js';
import {
  createFakeSignatureDb,
  createTransitionHarness,
  makeConnection,
  TENANT_ID,
} from '../signature/signature.spec.support.js';
import { EstimateSignatureHandler } from './estimate-signature.handler.js';
import { WorkshopEstimateSignatureService } from './workshop-estimate-signature.service.js';

/** AUT-3885: no signing link for a private customer who was never in the shop, on every path that creates one. */

const SITE_ID = 'site-1';
const VERSION_ID = 'ev-1';
const CUSTOMER = {
  id: 'cust-1',
  email: 'erika@example.test',
  contact_email_ok: true,
  preferred_language: 'de',
};

function setup(orderFacts: Record<string, unknown> = {}) {
  const connection = makeConnection({ site_ids: [] });
  const db = createFakeSignatureDb({ connections: [connection] });
  const order = {
    status: 'INTAKE',
    vehicle_handed_over_at: null,
    intake_channel: 'REMOTE_ONLY',
    check_in: null,
    ...orderFacts,
  };
  const workshopEstimateVersion = {
    // The send-path rule reads the order facts, the already-sent path the signable version.
    findFirstOrThrow: () =>
      Promise.resolve({
        snapshot: { customer: { type: 'PRIVATE' } },
        estimate: { workshop_order: order },
      }),
    findFirst: () =>
      Promise.resolve({
        id: VERSION_ID,
        status: 'SENT',
        valid_until: new Date(Date.now() + 86_400_000),
        legal_entity_id: connection.legal_entity_id,
        retain_until: null,
        legal_hold: false,
        pdf_sha256: 'a'.repeat(64),
        pdf_generated_at: new Date(),
        estimate: {
          workshop_order_id: 'order-1',
          workshop_order: {
            approver_kind: null,
            customer: CUSTOMER,
            bill_to_customer: null,
            approver_customer: null,
          },
        },
      }),
  };
  const transaction = db.prisma.$transaction;
  const prisma = {
    ...db.prisma,
    user: {
      findFirst: () => Promise.resolve({ id: 'user-1' }),
      findUnique: () => Promise.resolve({ id: 'user-1' }),
    },
    tenantMember: { findFirst: () => Promise.resolve({ id: 'tm-1' }) },
    siteMembership: { findFirst: () => Promise.resolve({ id: 'sm-1' }) },
    $transaction: <T>(fn: (tx: never) => Promise<T>) =>
      transaction((tx) =>
        fn({
          ...tx,
          workshopEstimateVersion,
          signatureRequest: {
            ...tx.signatureRequest,
            // The fake table sets no column defaults, and the response DTO prints `created_at`.
            create: (args: { data: Record<string, unknown> }) =>
              tx.signatureRequest.create({
                data: { created_at: new Date(), ...args.data },
              }),
          },
        } as never),
      ),
  };
  const tx = { ...db.prisma, workshopEstimateVersion } as never;

  const { transitions } = createTransitionHarness(SignatureTransitionService);
  const registry = new SignatureSubjectHandlerRegistry();
  new EstimateSignatureHandler(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    registry,
  ).onModuleInit();
  const requests = new SignatureRequestService(
    prisma as never,
    transitions,
    { enqueue: vi.fn(() => Promise.resolve(true)) } as never,
    registry,
  );
  const service = new WorkshopEstimateSignatureService(
    prisma as never,
    {
      getTenantId: () => Promise.resolve(TENANT_ID),
      getAuthenticatedUser: () => ({ role: 'OWNER', userId: 'u-1' }),
    } as never,
    { getSiteId: () => Promise.resolve(SITE_ID) } as never,
    {} as never,
    requests,
  );

  const duringSend = (channel: 'TABLET' | 'LINK_EMAIL' | 'LINK_HANDOUT') =>
    service.createForSendInTx(tx, {
      scope: { tenantId: TENANT_ID, siteId: SITE_ID },
      version: {
        id: VERSION_ID,
        legalEntityId: connection.legal_entity_id,
        workshopOrderId: 'order-1',
        retainUntil: null,
        legalHold: false,
      },
      customer: { ...CUSTOMER, preferred_language: 'de' as const },
      input: { channel, clientId: 'tablet-1' },
      actorUserId: null,
      now: new Date(),
    });
  const afterSend = (channel: 'TABLET' | 'LINK_EMAIL' | 'LINK_HANDOUT') =>
    service.createForSentVersion(VERSION_ID, {
      channel,
      clientId: 'tablet-1',
    });
  return { db, duringSend, afterSend };
}

const REFUSED = { response: { code: 'ESTIMATE_ORDER_REMOTE_ONLY' } };

describe.each(['duringSend', 'afterSend'] as const)(
  'signing request %s for a customer who was never in the shop',
  (path) => {
    it('WHEN a link by email is asked for THEN it is refused and no request exists', async () => {
      const setUp = setup();

      await expect(setUp[path]('LINK_EMAIL')).rejects.toMatchObject(REFUSED);
      expect(setUp.db.requests.size).toBe(0);
    });

    it('WHEN a handed-over link is asked for THEN it is refused and no request exists', async () => {
      const setUp = setup();

      await expect(setUp[path]('LINK_HANDOUT')).rejects.toMatchObject(REFUSED);
      expect(setUp.db.requests.size).toBe(0);
    });

    it('WHEN the customer signs on the tablet THEN the request is created', async () => {
      await expect(setup()[path]('TABLET')).resolves.toMatchObject({
        channel: 'TABLET',
      });
    });

    it('WHEN the car is checked in THEN a signing link is created again', async () => {
      const { [path]: create } = setup({ check_in: { status: 'COMPLETED' } });

      await expect(create('LINK_HANDOUT')).resolves.toMatchObject({
        channel: 'LINK_HANDOUT',
      });
    });
  },
);
