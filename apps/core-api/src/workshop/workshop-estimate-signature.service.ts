import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  UnprocessableEntityException,
} from '@nestjs/common';
import type {
  AutosignConnection,
  Customer,
  Prisma,
  SignatureRequest,
} from '@prisma/client';
import { Prisma as PrismaRuntime } from '@prisma/client';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { forbiddenPermission } from '../permissions/forbidden-permission.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { toSignatureRequestDto } from '../signature/signature-request.mapper.js';
import type { SignatureRequestResponseDto } from '../signature/signature-request.dto.js';
import { SignatureRequestService } from '../signature/signature-request.service.js';
import { isPlainEmailAddress } from '../notifications/email/email-address.js';
import { resolveEstimateRecipient } from './workshop-estimate-recipient.js';
import { resolveCustomerEstimateRecipientEmail } from './workshop-estimate-customer-email.js';
import { assertVersionDecidable } from './workshop-estimate-decision.helpers.js';
import {
  findActorUserId,
  resolveEstimateReadScope,
  resolveEstimateScope,
  type EstimateScope,
  scopedVersionWhere,
} from './workshop-estimate-scope.js';
import { queueEstimatePdfAfterSend } from './workshop-estimate-after-send.js';
import { WorkshopEstimatePdfService } from './workshop-estimate-pdf.service.js';
import { PENDING_DOCUMENT_SHA256 } from '../signature/signature-dispatch.service.js';
import type { EstimateSignatureInputDto } from './dto/estimate-signature-request.dto.js';

export type EstimateSignatureInput = Pick<
  EstimateSignatureInputDto,
  'channel' | 'clientId' | 'recipientEmail'
>;

/** What a request needs to know about the sent version (read inside the creating transaction). */
type SignableVersion = {
  id: string;
  legalEntityId: string;
  workshopOrderId: string;
  retainUntil: Date | null;
  legalHold: boolean;
  /** Null while the estimate PDF is still rendering: the dispatch pins the hash then. */
  pdfSha256: string | null;
};

type CreateParams = {
  scope: EstimateScope;
  version: SignableVersion;
  customer: Pick<
    Customer,
    'id' | 'email' | 'contact_email_ok' | 'preferred_language'
  >;
  input: EstimateSignatureInput;
  actorUserId: string | null;
  clientRequestKey?: string;
  now: Date;
};

const SIGNEE_SELECT = {
  id: true,
  email: true,
  contact_email_ok: true,
  preferred_language: true,
} as const;

/**
 * The estimate side of the signature core (ADR-0049 §3.2, §4, §8.1): creates requests for a version, lists them and
 * cancels open ones when the version is superseded or decided through another channel. The core never imports it.
 */
@Injectable()
export class WorkshopEstimateSignatureService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
    @Inject(PermissionResolver) private readonly resolver: PermissionResolver,
    @Inject(SignatureRequestService)
    private readonly requests: SignatureRequestService,
    @Optional()
    @Inject(WorkshopEstimatePdfService)
    private readonly pdf?: WorkshopEstimatePdfService,
  ) {}

  /** 403 unless the member holds `workshop.estimate.signature.request` (TECH never does). */
  async assertMayRequest(): Promise<void> {
    const access = await this.resolver.resolveUser(
      this.tenantContext.getAuthenticatedUser(),
    );
    if (!access?.permissions.has('workshop.estimate.signature.request')) {
      throw forbiddenPermission();
    }
  }

  /** Wakes the dispatch worker after the creating transaction committed. */
  enqueueDispatch(request: Pick<SignatureRequest, 'id' | 'tenant_id'>) {
    return this.requests.enqueueDispatch(request);
  }

  /** Inside the send transaction: the request is created together with the version's `SENT` state. */
  createForSendInTx(
    tx: Prisma.TransactionClient,
    params: Omit<CreateParams, 'version'> & {
      version: Omit<SignableVersion, 'pdfSha256'>;
    },
  ): Promise<SignatureRequest> {
    return this.createInTx(tx, {
      ...params,
      version: { ...params.version, pdfSha256: null },
    });
  }

  /** `POST …/signature-requests` for a version that is already `SENT`. */
  async createForSentVersion(
    versionId: string,
    input: EstimateSignatureInput,
    idempotencyKey?: string,
  ): Promise<SignatureRequestResponseDto> {
    const scope = await resolveEstimateScope({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      siteContext: this.siteContext,
    });
    const actorUserId = await findActorUserId({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      tenantId: scope.tenantId,
    });
    const clientRequestKey = idempotencyKey?.trim() || undefined;
    const now = new Date();
    const created = await this.prisma
      .$transaction(async (tx) => {
        const replay = clientRequestKey
          ? await tx.signatureRequest.findFirst({
              where: {
                tenant_id: scope.tenantId,
                client_request_key: clientRequestKey,
                workshop_estimate_version_id: versionId,
              },
            })
          : null;
        if (replay) return { request: replay, isNew: false };
        const { version, customer, pdfGenerated } = await this.loadSentVersion(
          tx,
          scope,
          versionId,
          now,
        );
        await this.assertNoOpenRequest(tx, scope.tenantId, versionId);
        const request = await this.createInTx(tx, {
          scope,
          version,
          customer,
          input,
          actorUserId,
          clientRequestKey,
          now,
        });
        return { request, isNew: true, pdfGenerated };
      })
      .catch(mapCreateError);
    if (created.isNew) {
      if (!created.pdfGenerated && this.pdf) {
        await queueEstimatePdfAfterSend(this.pdf, scope, versionId);
      }
      await this.requests.enqueueDispatch(created.request);
    }
    return toSignatureRequestDto(created.request);
  }

  /** `GET …/signature-requests`: the requests of one version, newest first. */
  async list(versionId: string): Promise<SignatureRequestResponseDto[]> {
    const scope = await resolveEstimateReadScope({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      siteContext: this.siteContext,
    });
    const version = await this.prisma.workshopEstimateVersion.findFirst({
      where: scopedVersionWhere(versionId, scope),
      select: { id: true },
    });
    if (!version) {
      throw new NotFoundException({
        code: 'ESTIMATE_VERSION_NOT_FOUND',
        message: 'Workshop estimate version not found',
      });
    }
    const rows = await this.prisma.signatureRequest.findMany({
      where: {
        tenant_id: scope.tenantId,
        workshop_estimate_version_id: versionId,
      },
      orderBy: { created_at: 'desc' },
    });
    return rows.map(toSignatureRequestDto);
  }

  /** A newer version was sent: every open request of the estimate's other versions is cancelled (same transaction). */
  async cancelSupersededInTx(
    tx: Prisma.TransactionClient,
    input: {
      tenantId: string;
      estimateId: string;
      keepVersionId: string;
      actorUserId: string | null;
    },
  ): Promise<void> {
    await this.requests.cancelOpenInTx(
      tx,
      {
        tenantId: input.tenantId,
        estimateId: input.estimateId,
        exceptVersionId: input.keepVersionId,
      },
      'ESTIMATE_SUPERSEDED',
      input.actorUserId,
    );
  }

  /** The order was cancelled: the version's open requests are cancelled like those of an expired version. */
  async cancelWithdrawnInTx(
    tx: Prisma.TransactionClient,
    input: { tenantId: string; versionId: string },
  ): Promise<void> {
    await this.requests.cancelOpenInTx(
      tx,
      {
        tenantId: input.tenantId,
        workshopEstimateVersionId: input.versionId,
      },
      'ESTIMATE_EXPIRED',
      null,
    );
  }

  /** Another channel decided the version (or a signature did): the remaining open requests are cancelled. */
  async cancelDecidedInTx(
    tx: Prisma.TransactionClient,
    input: {
      tenantId: string;
      versionId: string;
      actorUserId: string | null;
      exceptRequestId?: string;
    },
  ): Promise<void> {
    await this.requests.cancelOpenInTx(
      tx,
      {
        tenantId: input.tenantId,
        workshopEstimateVersionId: input.versionId,
        exceptRequestId: input.exceptRequestId,
      },
      'ESTIMATE_DECIDED',
      input.actorUserId,
    );
  }

  private async createInTx(
    tx: Prisma.TransactionClient,
    params: CreateParams,
  ): Promise<SignatureRequest> {
    const { scope, version, customer, input } = params;
    const connection = await this.resolveConnection(tx, scope, version);
    const target = resolveTarget(connection, scope.siteId, customer, input);
    return this.requests.createInTx(
      tx,
      {
        tenantId: scope.tenantId,
        siteId: scope.siteId,
        legalEntityId: version.legalEntityId,
        connectionId: connection.id,
        kind: 'WORKSHOP_ESTIMATE',
        workshopEstimateVersionId: version.id,
        workshopOrderId: version.workshopOrderId,
        customerId: customer.id,
        channel: input.channel,
        targetClientId: target.clientId,
        recipientEmail: target.recipientEmail,
        documentSha256: version.pdfSha256 ?? PENDING_DOCUMENT_SHA256,
        clientRequestKey: params.clientRequestKey,
        createdByUserId: params.actorUserId,
        retainUntil: version.retainUntil,
        legalHold: version.legalHold,
      },
      params.now,
    );
  }

  /** The enabled connection of the version's legal entity; never another company's installation (ADR-0049 §2). */
  private async resolveConnection(
    tx: Prisma.TransactionClient,
    scope: EstimateScope,
    version: SignableVersion,
  ): Promise<AutosignConnection> {
    const connection = await tx.autosignConnection.findFirst({
      where: {
        tenant_id: scope.tenantId,
        legal_entity_id: version.legalEntityId,
        enabled: true,
        retired_at: null,
      },
    });
    const usable =
      connection &&
      connection.enabled_kinds.includes('WORKSHOP_ESTIMATE') &&
      (connection.site_ids.length === 0 ||
        connection.site_ids.includes(scope.siteId));
    if (!usable) {
      throw new UnprocessableEntityException({
        code: 'AUTOSIGN_NOT_CONFIGURED',
        message:
          'autosign is not set up for the seller of this estimate and site.',
      });
    }
    return connection;
  }

  private async loadSentVersion(
    tx: Prisma.TransactionClient,
    scope: EstimateScope,
    versionId: string,
    now: Date,
  ) {
    const row = await tx.workshopEstimateVersion.findFirst({
      where: {
        id: versionId,
        tenant_id: scope.tenantId,
        estimate: { site_id: scope.siteId },
      },
      select: {
        id: true,
        status: true,
        valid_until: true,
        legal_entity_id: true,
        retain_until: true,
        legal_hold: true,
        pdf_sha256: true,
        pdf_generated_at: true,
        estimate: {
          select: {
            workshop_order_id: true,
            workshop_order: {
              select: {
                approver_kind: true,
                customer: { select: SIGNEE_SELECT },
                bill_to_customer: { select: SIGNEE_SELECT },
                approver_customer: { select: SIGNEE_SELECT },
              },
            },
          },
        },
      },
    });
    if (!row) {
      throw new NotFoundException({
        code: 'ESTIMATE_VERSION_NOT_FOUND',
        message: 'Workshop estimate version not found',
      });
    }
    assertVersionDecidable(row, now);
    const customer = resolveEstimateRecipient(row.estimate.workshop_order);
    if (!row.legal_entity_id || !customer) {
      throw new ConflictException({
        code: 'ESTIMATE_VERSION_NOT_DECIDABLE',
        message: 'The estimate version has no seller or customer to sign for.',
      });
    }
    return {
      customer,
      pdfGenerated: row.pdf_generated_at !== null,
      version: {
        id: row.id,
        legalEntityId: row.legal_entity_id,
        workshopOrderId: row.estimate.workshop_order_id,
        retainUntil: row.retain_until,
        legalHold: row.legal_hold,
        pdfSha256: row.pdf_sha256,
      },
    };
  }

  private async assertNoOpenRequest(
    tx: Prisma.TransactionClient,
    tenantId: string,
    versionId: string,
  ): Promise<void> {
    const open = await tx.signatureRequest.findFirst({
      where: {
        tenant_id: tenantId,
        workshop_estimate_version_id: versionId,
        status: { in: ['PREPARING', 'SENT', 'PARTIALLY_SIGNED'] },
      },
      select: { id: true },
    });
    if (open) throw openRequestConflict();
  }
}

/** Tablet and email targets for the channel; 422 with a stable code when the target is missing. */
function resolveTarget(
  connection: AutosignConnection,
  siteId: string,
  customer: Pick<Customer, 'email' | 'contact_email_ok'>,
  input: EstimateSignatureInput,
): { clientId?: string; recipientEmail?: string } {
  if (input.channel === 'TABLET') {
    const clientId = input.clientId ?? defaultClientId(connection, siteId);
    if (!clientId) {
      throw new UnprocessableEntityException({
        code: 'SIGNATURE_CLIENT_REQUIRED',
        message: 'Choose the tablet the customer signs on.',
      });
    }
    return { clientId };
  }
  if (input.channel === 'LINK_EMAIL') {
    const recipientEmail =
      input.recipientEmail ?? resolveCustomerEstimateRecipientEmail(customer);
    if (!isPlainEmailAddress(recipientEmail)) {
      throw new UnprocessableEntityException({
        code: 'SIGNATURE_RECIPIENT_INVALID',
        message: 'The email address for the signing link is not valid.',
      });
    }
    return { recipientEmail };
  }
  return {};
}

export function defaultClientId(
  connection: Pick<AutosignConnection, 'default_client_id_by_site'>,
  siteId: string,
): string | undefined {
  const map = connection.default_client_id_by_site;
  if (typeof map !== 'object' || map === null || Array.isArray(map)) {
    return undefined;
  }
  const value = (map as Record<string, unknown>)[siteId];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function openRequestConflict(): ConflictException {
  return new ConflictException({
    code: 'SIGNATURE_REQUEST_OPEN',
    message: 'This estimate version already has an open signature request.',
  });
}

/** The unique indexes (open request per version, idempotency key) answer 409 for the second writer. */
function mapCreateError(error: unknown): never {
  if (
    error instanceof PrismaRuntime.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  ) {
    throw openRequestConflict();
  }
  throw error;
}
