import { createHash, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AuditLogAction, type EInvoiceDispatch, Prisma } from '@prisma/client';
import { mailFailureSignal } from '../common/logging/operational-signals.js';
import { AuditService } from '../audit/audit.service.js';
import { PdfStorage } from '../common/pdf/pdf-storage.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SideEffectGuard } from '../dry-run/side-effect-guard.js';
import { isPlainEmailAddress } from '../notifications/email/email-address.js';
import {
  EmailProviderError,
  type OutgoingEmail,
} from '../notifications/email/email-provider.js';
import { EmailProviderResolver } from '../notifications/email/email-provider.resolver.js';
import { decideEmailDelivery } from '../notifications/notification-decision.js';
import { readNotificationDeliveryConfig } from '../notifications/notification-delivery.config.js';
import {
  accessOfMember,
  memberAccessSelect,
} from '../permissions/permission-resolver.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { requireActiveCurrentUser } from '../site/site.authorization.js';
import {
  billedCustomerId,
  deliveredKind,
  documentNumber,
  E_INVOICE_NOT_READY_CODE,
  EInvoiceArchiveReader,
  type EInvoiceParent,
  type OwnedEInvoice,
  publicationOf,
  readArchivedArtifact,
} from './e-invoice-archive.reader.js';
import { buildEInvoiceEmail } from './e-invoice-delivery-email.js';
import {
  E_INVOICE_EMAIL_CHANNEL,
  findDeliveryBlocker,
} from './e-invoice-delivery.policy.js';

export const E_INVOICE_DELIVERY_BLOCKED_CODE = 'E_INVOICE_DELIVERY_BLOCKED';
export const E_INVOICE_RECIPIENT_INVALID_CODE = 'E_INVOICE_RECIPIENT_INVALID';
export const E_INVOICE_DELIVERY_KEY_CONFLICT_CODE =
  'E_INVOICE_DELIVERY_KEY_CONFLICT';
export const E_INVOICE_IDEMPOTENCY_KEY_REQUIRED_CODE =
  'E_INVOICE_IDEMPOTENCY_KEY_REQUIRED';

const BATCH = 20;
const LEASE_MS = 5 * 60_000;
const SEND_TIMEOUT_MS = 15_000;
const MAX_ATTEMPTS = 5;
const MAX_BACKOFF_MINUTES = 60;

/** Rule IDs on the outbox row, not API errors. */
const OUTCOME_UNKNOWN = 'OUTCOME_UNKNOWN';
const ARCHIVE_UNAVAILABLE = 'ARCHIVE_UNAVAILABLE';

type Outcome = {
  state: 'SENT' | 'RETRYABLE' | 'HELD' | 'REVIEW' | 'FAILED';
  error_code?: string;
  provider_ref?: string;
};

const held = (code: string): Outcome => ({ state: 'HELD', error_code: code });

/**
 * A provider that answered "no" may be asked again. A timeout or an unexpected error leaves open
 * whether the message left, so a person decides before anything is sent twice.
 */
function failedSend(error: unknown, attempt: number): Outcome {
  if (!(error instanceof EmailProviderError) || error.code === 'TIMEOUT') {
    return { state: 'REVIEW', error_code: OUTCOME_UNKNOWN };
  }
  const retry = error.kind === 'transient' && attempt < MAX_ATTEMPTS;
  return { state: retry ? 'RETRYABLE' : 'FAILED', error_code: error.code };
}

const permissionFor = (document: OwnedEInvoice) =>
  document.invoice_id
    ? ('invoice.einvoice.send' as const)
    : ('credit_note.einvoice.send' as const);

/**
 * E-mail delivery of archived e-invoices over the outbox (AUT-4300, ADR-0054 §3). A delivery only
 * ever refers to the document; the bytes are read from the verified generation on each attempt, so
 * a retry sends what the first attempt sent. The financial document is never written.
 */
@Injectable()
export class EInvoiceDeliveryService {
  private readonly logger = new Logger(EInvoiceDeliveryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly archive: EInvoiceArchiveReader,
    private readonly storage: PdfStorage,
    private readonly providers: EmailProviderResolver,
    private readonly audit: AuditService,
  ) {}

  /** The same key and recipient return the first delivery; a new key is a new, audited send. */
  async request(
    parent: EInvoiceParent,
    idempotencyKey: string | undefined,
    recipientCustomerId: string,
  ) {
    const key = idempotencyKey?.trim();
    if (!key) {
      throw new BadRequestException({
        code: E_INVOICE_IDEMPOTENCY_KEY_REQUIRED_CODE,
        message: 'Send the Idempotency-Key header.',
      });
    }
    const document = await this.archive.requireDocument(parent);
    const sha256 = createHash('sha256')
      .update(`${E_INVOICE_EMAIL_CHANNEL}:${recipientCustomerId}`)
      .digest('hex');
    const earlier = document.dispatches.find(
      (row) => row.operation === 'EMAIL' && row.request_key === key,
    );
    if (earlier) return replay(earlier, sha256);
    await this.assertDeliverable(document, recipientCustomerId);
    return this.create(document, key, sha256, recipientCustomerId);
  }

  private async assertDeliverable(
    document: OwnedEInvoice,
    recipientCustomerId: string,
  ): Promise<void> {
    if (publicationOf(document)?.state !== 'READY') {
      throw new ConflictException({
        code: E_INVOICE_NOT_READY_CODE,
        message: 'The e-invoice is not archived and verified yet.',
      });
    }
    const blocker = await findDeliveryBlocker(this.prisma, {
      tenantId: document.tenant_id,
      legalEntityId: document.legal_entity_id,
      profileCode: document.profile_code,
      customerId: billedCustomerId(document),
    });
    if (blocker) {
      throw new ConflictException({
        code: E_INVOICE_DELIVERY_BLOCKED_CODE,
        message: `E-invoice delivery is blocked: ${blocker}.`,
      });
    }
    const recipient =
      recipientCustomerId === billedCustomerId(document)
        ? await this.recipient(document.tenant_id, recipientCustomerId)
        : null;
    if (!recipient) {
      throw new UnprocessableEntityException({
        code: E_INVOICE_RECIPIENT_INVALID_CODE,
        message:
          'Only the billed customer with an e-mail address can receive it.',
      });
    }
  }

  private async create(
    document: OwnedEInvoice,
    key: string,
    sha256: string,
    recipientCustomerId: string,
  ) {
    const user = await requireActiveCurrentUser(
      this.prisma,
      this.tenantContext,
      document.tenant_id,
    );
    const id = randomUUID();
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.eInvoiceDispatch.create({
          data: {
            id,
            tenant_id: document.tenant_id,
            document_id: document.id,
            operation: E_INVOICE_EMAIL_CHANNEL,
            request_key: key,
            request_sha256: sha256,
            recipient_ref: recipientCustomerId,
            requested_by: user.id,
          },
        });
        await this.audit.recordTenantMutation(
          {
            // On the document itself, so the send shows in its change history.
            entityType: document.invoice_id ? 'Invoice' : 'CreditNote',
            entityId: (document.invoice_id ?? document.credit_note_id)!,
            action: AuditLogAction.UPDATE,
            after: { event: 'E_INVOICE_DELIVERY_REQUESTED', delivery_id: id },
          },
          tx,
        );
      });
    } catch (error) {
      // A concurrent request with the same key created it first.
      if (
        !(error instanceof Prisma.PrismaClientKnownRequestError) ||
        error.code !== 'P2002'
      ) {
        throw error;
      }
      const first = await this.prisma.eInvoiceDispatch.findFirstOrThrow({
        where: {
          tenant_id: document.tenant_id,
          document_id: document.id,
          operation: E_INVOICE_EMAIL_CHANNEL,
          request_key: key,
        },
      });
      return replay(first, sha256);
    }
    return { id, state: 'PENDING' };
  }

  /** One tenant's pass under a worker context. */
  async deliverTenant(tenantId: string, now = new Date()): Promise<void> {
    await this.reviewAbandoned(tenantId, now);
    const due = await this.prisma.eInvoiceDispatch.findMany({
      where: {
        tenant_id: tenantId,
        operation: E_INVOICE_EMAIL_CHANNEL,
        state: { in: ['PENDING', 'RETRYABLE'] },
        OR: [{ retry_at: null }, { retry_at: { lte: now } }],
      },
      orderBy: [
        { retry_at: { sort: 'asc', nulls: 'first' } },
        { createdAt: 'asc' },
      ],
      take: BATCH,
    });
    for (const row of due) {
      const attempt = row.attempt + 1;
      const claimed = await this.prisma.eInvoiceDispatch.updateMany({
        where: {
          id: row.id,
          tenant_id: tenantId,
          state: row.state,
          attempt: row.attempt,
        },
        data: {
          state: 'SENDING',
          attempt,
          lease_until: new Date(now.getTime() + LEASE_MS),
        },
      });
      if (claimed.count !== 1) continue;
      await this.deliver({ ...row, attempt }, now);
    }
  }

  /** A claim that ran out may have sent the message already; it is never sent again by itself. */
  private async reviewAbandoned(tenantId: string, now: Date): Promise<void> {
    const abandoned = await this.prisma.eInvoiceDispatch.updateManyAndReturn({
      where: {
        tenant_id: tenantId,
        operation: E_INVOICE_EMAIL_CHANNEL,
        state: 'SENDING',
        lease_until: { lt: now },
      },
      data: {
        state: 'REVIEW',
        error_code: OUTCOME_UNKNOWN,
        lease_until: null,
      },
      select: { id: true, tenant_id: true },
    });
    for (const row of abandoned) {
      this.signalUnsent(row, { state: 'REVIEW', error_code: OUTCOME_UNKNOWN });
    }
  }

  /**
   * AUT-4264: a dispatch that is not tried again by itself (failed, or a person must check whether it
   * left) raises the mail failure alert. HELD is excluded: nothing failed, a rule refused the send.
   */
  private signalUnsent(
    row: Pick<EInvoiceDispatch, 'id' | 'tenant_id'>,
    outcome: Outcome,
  ): void {
    if (outcome.state !== 'FAILED' && outcome.state !== 'REVIEW') return;
    this.logger.error(
      mailFailureSignal({
        source: 'e_invoice',
        id: row.id,
        tenantId: row.tenant_id,
        code: outcome.error_code ?? 'UNKNOWN',
      }),
    );
  }

  private async deliver(row: EInvoiceDispatch, now: Date): Promise<void> {
    let outcome: Outcome;
    try {
      outcome = await this.attempt(row, now);
    } catch {
      // Nothing has left: `attempt` catches its own send. Try again later.
      outcome = {
        state: row.attempt < MAX_ATTEMPTS ? 'RETRYABLE' : 'FAILED',
        error_code: ARCHIVE_UNAVAILABLE,
      };
    }
    this.signalUnsent(row, outcome);
    const backoff = Math.min(2 ** row.attempt, MAX_BACKOFF_MINUTES) * 60_000;
    await this.prisma.eInvoiceDispatch.updateMany({
      where: {
        id: row.id,
        tenant_id: row.tenant_id,
        state: 'SENDING',
        attempt: row.attempt,
      },
      data: {
        state: outcome.state,
        error_code: outcome.error_code ?? null,
        provider_ref: outcome.provider_ref ?? null,
        retry_at:
          outcome.state === 'RETRYABLE'
            ? new Date(now.getTime() + backoff)
            : null,
        lease_until: null,
      },
    });
    if (outcome.state !== 'SENT') {
      // Correlation ID, status and rule ID only.
      this.logger.warn(
        `E-invoice delivery ${outcome.state}: ${row.id}, rule ${outcome.error_code ?? ''}.`,
      );
    }
  }

  private async attempt(row: EInvoiceDispatch, now: Date): Promise<Outcome> {
    const document = await this.load(row);
    if (!(await this.requesterStillAllowed(row, document))) {
      return held('REQUESTER_NOT_AUTHORIZED');
    }
    if (publicationOf(document)?.state !== 'READY') {
      return held('PUBLICATION_NOT_READY');
    }
    const blocker = await findDeliveryBlocker(this.prisma, {
      tenantId: row.tenant_id,
      legalEntityId: document.legal_entity_id,
      profileCode: document.profile_code,
      customerId: billedCustomerId(document),
      now,
    });
    if (blocker) return held(blocker);
    const message = await this.message(row, document);
    if (!message) return held('RECIPIENT_MISSING');
    return this.send(row, message);
  }

  private load(row: EInvoiceDispatch): Promise<OwnedEInvoice> {
    return this.prisma.eInvoiceDocument.findFirstOrThrow({
      where: { id: row.document_id, tenant_id: row.tenant_id },
      include: {
        artifacts: true,
        dispatches: true,
        invoice: { select: { invoice_number: true, customer_id: true } },
        credit_note: {
          select: {
            credit_number: true,
            original_invoice: { select: { customer_id: true } },
          },
        },
      },
    });
  }

  /** The grants that allowed the request are read again when it is dispatched. */
  private async requesterStillAllowed(
    row: EInvoiceDispatch,
    document: OwnedEInvoice,
  ): Promise<boolean> {
    const userId = row.requested_by ?? '';
    const member = await this.prisma.tenantMember.findFirst({
      where: { tenant_id: row.tenant_id, user_id: userId, is_active: true },
      select: memberAccessSelect(row.tenant_id),
    });
    const site = await this.prisma.siteMembership.findFirst({
      where: {
        tenant_id: row.tenant_id,
        user_id: userId,
        site_id: document.site_id,
        is_active: true,
        site: { is_active: true },
      },
      select: { id: true },
    });
    return Boolean(
      site &&
      member &&
      accessOfMember(member).permissions.has(permissionFor(document)),
    );
  }

  private recipient(tenantId: string, customerId: string) {
    return this.prisma.client.customer
      .findFirst({
        where: { id: customerId, tenant_id: tenantId },
        select: { email: true, preferred_language: true },
      })
      .then((customer) => {
        const email = customer?.email?.trim() ?? '';
        return isPlainEmailAddress(email)
          ? { email, language: customer?.preferred_language ?? 'de' }
          : null;
      });
  }

  private async message(
    row: EInvoiceDispatch,
    document: OwnedEInvoice,
  ): Promise<(Omit<OutgoingEmail, 'from'> & { fromName: string }) | null> {
    const recipient = await this.recipient(
      row.tenant_id,
      row.recipient_ref ?? '',
    );
    if (!recipient || row.recipient_ref !== billedCustomerId(document)) {
      return null;
    }
    const seller = await this.prisma.legalEntity.findFirstOrThrow({
      where: { id: document.legal_entity_id, tenant_id: row.tenant_id },
      select: { name: true, email: true },
    });
    const file = await readArchivedArtifact(
      this.storage,
      document,
      deliveredKind(document.profile_code),
    );
    const { subject, text } = buildEInvoiceEmail(
      {
        number: documentNumber(document),
        creditNote: !document.invoice_id,
        sellerName: seller.name,
      },
      recipient.language,
    );
    return {
      fromName: seller.name,
      to: recipient.email,
      replyTo: seller.email ? { email: seller.email, name: seller.name } : null,
      subject,
      text,
      tags: ['e-invoice'],
      attachments: [
        {
          filename: file.filename,
          contentType: file.contentType,
          content: file.body,
        },
      ],
    };
  }

  private async send(
    row: EInvoiceDispatch,
    {
      fromName,
      ...message
    }: Omit<OutgoingEmail, 'from'> & { fromName: string },
  ): Promise<Outcome> {
    const config = readNotificationDeliveryConfig();
    const decision = decideEmailDelivery({
      mode: config.mode,
      liveProvider: config.liveProvider,
      allowlist: config.allowlist,
      recipientEmail: message.to,
    });
    if (decision.action === 'suppress' || !config.fromAddress) {
      return held('EMAIL_DISABLED');
    }
    SideEffectGuard.assertAllowed('EMAIL');
    try {
      const result = await this.providers.resolve(decision.provider).send(
        { ...message, from: { email: config.fromAddress, name: fromName } },
        {
          idempotencyKey: `e-invoice-${row.id}`,
          signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
        },
      );
      return { state: 'SENT', provider_ref: result.providerMessageId };
    } catch (error) {
      return failedSend(error, row.attempt);
    }
  }
}

function replay(row: EInvoiceDispatch, sha256: string) {
  if (row.request_sha256 !== sha256) {
    throw new ConflictException({
      code: E_INVOICE_DELIVERY_KEY_CONFLICT_CODE,
      message: 'This Idempotency-Key belongs to another request.',
    });
  }
  return { id: row.id, state: row.state };
}
