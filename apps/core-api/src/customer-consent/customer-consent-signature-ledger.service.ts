import { Injectable } from '@nestjs/common';
import {
  AuditLogAction,
  Prisma,
  type Customer,
  type CustomerConsent,
  type CustomerConsentChannel,
  type CustomerConsentPurpose,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service.js';
import { CustomerConsentService } from './customer-consent.service.js';
import {
  paperChoiceKeyPrefix,
  stampProofChainRetainUntil,
} from './customer-consent-retention.helpers.js';

/** One checkbox of a signed privacy declaration, already read from the returned form. */
export type SignatureConsentChoice = {
  purpose: CustomerConsentPurpose;
  channel: CustomerConsentChannel;
  /** The exact wording of the checkbox (the manifest's `text_snapshot`). */
  textSnapshot: string;
  /** `true` when the customer ticked the box. */
  selected: boolean;
};

/** What happened to one choice. Stored in the evidence of the receipt, never as a form value. */
export type SignatureChoiceOutcome =
  | 'GRANTED'
  | 'REVOKED'
  /** Declined and there was no grant: no ledger event. */
  | 'DECLINED_NO_GRANT'
  /** Another source recorded a choice after the request was sent (ADR-0049 §6.4 step 3). */
  | 'NOT_APPLIED_NEWER_CHOICE'
  /** Ticked, but the channel needs an address the customer does not have. */
  | 'NOT_APPLIED_NO_CONTACT'
  /** The same request already wrote this event (replay). */
  | 'ALREADY_APPLIED';

export type SignatureChoiceResult = {
  purpose: CustomerConsentPurpose;
  channel: CustomerConsentChannel;
  outcome: SignatureChoiceOutcome;
};

export type SignatureChoiceOrigin =
  | { source: 'SIGNATURE'; signatureRequestId: string }
  | { source: 'PAPER'; receiptId: string; signingDayStart: Date };

export type ApplySignatureChoicesParams = {
  tenantId: string;
  controllerLegalEntityId: string;
  customer: Customer;
  /** What the choices were signed on: an autosign request or the receipt of a paper signature. */
  origin: SignatureChoiceOrigin;
  /** When the request went out (paper: the end of the signing day): a later choice of someone else wins. */
  sentAt: Date;
  signedAt: Date;
  templateVersionLabel: string;
  language: string;
  /** Ids, hashes and signing facts stored on every event; never form values. */
  evidence: Prisma.InputJsonObject;
  choices: readonly SignatureConsentChoice[];
  /** The member who recorded a paper signature; a digital signature has no staff actor. */
  actorMemberId?: string | null;
};

/** Channels that need an address of the customer; POST needs none. */
const ADDRESS_CHANNELS: readonly CustomerConsentChannel[] = [
  'EMAIL',
  'SMS',
  'PHONE',
];

/** `sig:<requestId>:` or `paper:<receiptId>:`, the start of every idempotency key of one signature. */
function choiceKeyPrefix(origin: SignatureChoiceOrigin): string {
  return origin.source === 'SIGNATURE'
    ? `sig:${origin.signatureRequestId}:`
    : paperChoiceKeyPrefix(origin.receiptId);
}

/** `<prefix><purpose>:<channel>` (ADR-0049 §6.4): one event per signature and choice, however often it is applied. */
export function signatureIdempotencyKey(
  origin: SignatureChoiceOrigin,
  purpose: CustomerConsentPurpose,
  channel: CustomerConsentChannel,
): string {
  return `${choiceKeyPrefix(origin)}${purpose}:${channel}`;
}

/**
 * Ledger write path for a customer's own choices in a signed privacy declaration (ADR-0049 §6.4 steps 3 and 4).
 * Same state-row lock, revision increment, audit and proof-chain stamping as `recordCommunicationEvent`, without the
 * staff `expected_revision` check because the customer is the actor. Append-only: it only ever adds events.
 */
@Injectable()
export class CustomerConsentSignatureLedgerService {
  constructor(
    private readonly consent: CustomerConsentService,
    private readonly audit: AuditService,
  ) {}

  async applyChoices(
    tx: Prisma.TransactionClient,
    params: ApplySignatureChoicesParams,
  ): Promise<SignatureChoiceResult[]> {
    if (params.choices.length === 0) return [];
    const { tenantId, controllerLegalEntityId, customer } = params;
    await this.consent.ensureCommunicationStateRowInTx(
      tx,
      tenantId,
      controllerLegalEntityId,
      customer.id,
    );
    const state = await this.consent.lockCommunicationState(
      tx,
      tenantId,
      controllerLegalEntityId,
      customer.id,
    );
    const controller = await tx.legalEntity.findFirst({
      where: { tenant_id: tenantId, id: controllerLegalEntityId },
      select: { country_iso: true },
    });
    let revision = state.revision;
    const results: SignatureChoiceResult[] = [];
    for (const choice of params.choices) {
      const outcome = await this.applyChoice(
        tx,
        params,
        choice,
        controller?.country_iso ?? null,
      );
      if (outcome === 'GRANTED' || outcome === 'REVOKED') revision += 1;
      results.push({
        purpose: choice.purpose,
        channel: choice.channel,
        outcome,
      });
    }
    if (revision !== state.revision) {
      await tx.customerCommunicationState.update({
        where: { id: state.id },
        data: { revision },
      });
    }
    return results;
  }

  private async applyChoice(
    tx: Prisma.TransactionClient,
    params: ApplySignatureChoicesParams,
    choice: SignatureConsentChoice,
    countryIso: string | null,
  ): Promise<SignatureChoiceOutcome> {
    const blocked = await this.blockedBy(tx, params, choice);
    if (blocked) return blocked;
    const latest = await tx.customerConsent.findFirst({
      where: ledgerKey(params, choice),
      orderBy: { sequence: 'desc' },
      select: { sequence: true, status: true },
    });
    if (!choice.selected && latest?.status !== 'GRANTED') {
      return 'DECLINED_NO_GRANT';
    }
    const contactPoint = await this.consent.resolveContactPoint(
      tx,
      params.tenantId,
      params.customer,
      choice.channel,
    );
    if (choice.selected && needsAddress(choice.channel) && !contactPoint) {
      return 'NOT_APPLIED_NO_CONTACT';
    }
    await this.writeEvent(tx, params, choice, {
      sequence: (latest?.sequence ?? 0) + 1,
      contactPointId: contactPoint?.id ?? null,
      countryIso,
    });
    return choice.selected ? 'GRANTED' : 'REVOKED';
  }

  /** The new ledger row, the proof-chain stamp of a withdrawal and the audit row. */
  private async writeEvent(
    tx: Prisma.TransactionClient,
    params: ApplySignatureChoicesParams,
    choice: SignatureConsentChoice,
    input: {
      sequence: number;
      contactPointId: string | null;
      countryIso: string | null;
    },
  ): Promise<void> {
    const created = await tx.customerConsent.create({
      data: eventData(params, choice, input),
    });
    if (!choice.selected) {
      await stampProofChainRetainUntil(tx, {
        tenantId: params.tenantId,
        controllerLegalEntityId: params.controllerLegalEntityId,
        customerId: params.customer.id,
        channel: choice.channel,
        purposes: [choice.purpose],
        cessationAt: params.signedAt,
        countryIso: input.countryIso,
      });
    }
    await this.auditCreated(tx, created);
  }

  /** A replay of this request, or a choice recorded after it was sent: nothing is written (ADR-0049 §6.4 step 3). */
  private async blockedBy(
    tx: Prisma.TransactionClient,
    params: ApplySignatureChoicesParams,
    choice: SignatureConsentChoice,
  ): Promise<SignatureChoiceOutcome | null> {
    const replay = await tx.customerConsent.findFirst({
      where: {
        tenant_id: params.tenantId,
        controller_legal_entity_id: params.controllerLegalEntityId,
        customer_id: params.customer.id,
        idempotency_key: signatureIdempotencyKey(
          params.origin,
          choice.purpose,
          choice.channel,
        ),
      },
      select: { id: true },
    });
    if (replay) return 'ALREADY_APPLIED';
    // A choice recorded after the request went out wins, whoever made it and whether it grants or withdraws.
    const newer = await tx.customerConsent.findFirst({
      where: {
        ...ledgerKey(params, choice),
        ...newerThanSignature(params, choice),
      },
      select: { id: true },
    });
    return newer ? 'NOT_APPLIED_NEWER_CHOICE' : null;
  }

  private auditCreated(
    tx: Prisma.TransactionClient,
    created: CustomerConsent,
  ): Promise<void> {
    return this.audit.recordTenantMutation(
      {
        entityType: 'CustomerConsent',
        entityId: created.id,
        action: AuditLogAction.CREATE,
        after: {
          id: created.id,
          purpose: created.purpose,
          channel: created.channel,
          status: created.status,
          sequence: created.sequence,
          source: created.source,
          signature_request_id: created.signature_request_id,
        },
        source:
          created.source === 'PAPER'
            ? 'customer-consent.paper'
            : 'customer-consent.signature',
      },
      tx,
    );
  }
}

/**
 * A request is compared by when a choice was recorded. A paper signature is often recorded long after it was
 * signed, so it is compared by when the other choice was made. A withdrawal on the signing day itself also wins
 * over a ticked box: which of the two came first is unknown.
 */
function newerThanSignature(
  params: ApplySignatureChoicesParams,
  choice: SignatureConsentChoice,
): Prisma.CustomerConsentWhereInput {
  if (params.origin.source === 'PAPER') {
    const after = { occurred_at: { gt: params.sentAt } };
    if (!choice.selected) return after;
    const sameDayWithdrawal = {
      status: 'REVOKED' as const,
      source: { not: 'PAPER' as const },
      occurred_at: { gte: params.origin.signingDayStart },
    };
    return { OR: [after, sameDayWithdrawal] };
  }
  return {
    recorded_at: { gt: params.sentAt },
    // `NOT (col = id)` skips NULL rows, and every staff or unsubscribe event has a NULL request id.
    OR: [
      { signature_request_id: null },
      { signature_request_id: { not: params.origin.signatureRequestId } },
    ],
  };
}

function needsAddress(channel: CustomerConsentChannel): boolean {
  return ADDRESS_CHANNELS.includes(channel);
}

/** The ledger slice of one (controller, customer, purpose, channel). */
function ledgerKey(
  params: ApplySignatureChoicesParams,
  choice: SignatureConsentChoice,
) {
  return {
    tenant_id: params.tenantId,
    controller_legal_entity_id: params.controllerLegalEntityId,
    customer_id: params.customer.id,
    channel: choice.channel,
    purpose: choice.purpose,
  };
}

function eventData(
  params: ApplySignatureChoicesParams,
  choice: SignatureConsentChoice,
  input: { sequence: number; contactPointId: string | null },
): Prisma.CustomerConsentUncheckedCreateInput {
  return {
    ...ledgerKey(params, choice),
    id: randomUUID(),
    contact_point_id: input.contactPointId,
    status: choice.selected ? 'GRANTED' : 'REVOKED',
    basis: choice.selected ? 'CONSENT' : null,
    sequence: input.sequence,
    occurred_at: params.signedAt,
    source: params.origin.source,
    actor_member_id: params.actorMemberId ?? null,
    text_version: params.templateVersionLabel,
    text_language: params.language,
    text_snapshot: choice.textSnapshot,
    evidence: params.evidence,
    signature_request_id:
      params.origin.source === 'SIGNATURE'
        ? params.origin.signatureRequestId
        : null,
    revoked_at: choice.selected ? null : params.signedAt,
    idempotency_key: signatureIdempotencyKey(
      params.origin,
      choice.purpose,
      choice.channel,
    ),
    retain_until: null,
  };
}
