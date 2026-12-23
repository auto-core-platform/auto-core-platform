import { Injectable, OnModuleInit } from '@nestjs/common';
import type {
  Customer,
  Prisma,
  PrivacyDeclarationTemplateVersion,
  SignatureRequest,
  SignatureRequestKind,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { CustomerConsentSignatureLedgerService } from '../customer-consent/customer-consent-signature-ledger.service.js';
import type { SignatureChoiceResult } from '../customer-consent/customer-consent-signature-ledger.service.js';
import { consentProofRetainUntil } from '../customer-consent/customer-consent-retention.helpers.js';
import { RequestContextService } from '../common/services/request-context.service.js';
import { DOMAIN_EVENT_TYPES } from '../domain-event-store/domain-event.constants.js';
import { buildDomainEventOccurrenceKey } from '../domain-event-store/domain-event.rows.js';
import { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { readManifest } from '../settings/privacy-declaration/privacy-declaration-manifest.js';
import type {
  SignatureDocumentBuild,
  SignatureEvidence,
  SignatureSubjectHandler,
} from '../signature/signature-subject-handler.js';
import { SignatureSubjectHandlerRegistry } from '../signature/signature-subject-handler.js';
import { SignatureTelemetry } from '../signature/signature-telemetry.js';
import { SignatureTransitionService } from '../signature/signature-transition.service.js';
import {
  readSignedForm,
  type SignedFormProblem,
} from './privacy-declaration-form.js';
import {
  buildDeclarationPayload,
  controlValues,
  type DeclarationSources,
} from './privacy-declaration-payload.js';

const FALLBACK_LANGUAGE = 'de';

/** The language the customer reads their documents in; templates carry no language of their own yet. */
function declarationLanguage(customer: Customer): string {
  return customer.preferred_language ?? FALLBACK_LANGUAGE;
}

/**
 * Subject handler of the privacy declaration (ADR-0049 §6). `buildDocument` sends the published template with read-only
 * prefill and hidden control fields, and never a consent checkbox value. `applySigned` verifies the returned form,
 * writes one receipt and the customer's own choices to the consent ledger, all in the core's transaction.
 */
@Injectable()
export class PrivacyDeclarationSignatureHandler
  implements SignatureSubjectHandler, OnModuleInit
{
  readonly kind: SignatureRequestKind = 'CUSTOMER_PRIVACY_DECLARATION';

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: SignatureSubjectHandlerRegistry,
    private readonly ledger: CustomerConsentSignatureLedgerService,
    private readonly transitions: SignatureTransitionService,
    private readonly domainEvents: DomainEventStoreService,
    private readonly requestContext: RequestContextService,
    private readonly telemetry: SignatureTelemetry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async buildDocument(
    request: SignatureRequest,
  ): Promise<SignatureDocumentBuild> {
    const sources = await this.loadSources(request);
    if (!sources) return { state: 'FAILED', errorCode: 'TEMPLATE_MISSING' };
    return { state: 'READY', payload: buildDeclarationPayload(sources) };
  }

  /** The inputs of the outbound document, or null when the template or the customer is gone (the request then fails). */
  private async loadSources(
    request: SignatureRequest,
  ): Promise<DeclarationSources | null> {
    const versionId = request.privacy_template_version_id;
    if (!versionId) return null;
    const where = { tenant_id: request.tenant_id };
    const [version, customer, entity, connection, site] = await Promise.all([
      this.prisma.privacyDeclarationTemplateVersion.findFirst({
        where: { ...where, id: versionId },
      }),
      this.prisma.customer.findFirst({
        where: { ...where, id: request.customer_id },
      }),
      this.prisma.legalEntity.findFirst({
        where: { ...where, id: request.legal_entity_id },
      }),
      this.prisma.autosignConnection.findFirst({
        where: { ...where, id: request.connection_id },
      }),
      this.prisma.site.findFirst({ where: { ...where, id: request.site_id } }),
    ]);
    if (!version || version.status === 'DRAFT' || !customer || !entity) {
      return null;
    }
    return { request, version, customer, entity, connection, site };
  }

  async applySigned(
    tx: Prisma.TransactionClient,
    request: SignatureRequest,
    evidence: SignatureEvidence,
  ): Promise<void> {
    const tenantId = request.tenant_id;
    const existing = await tx.customerPrivacyNoticeReceipt.findFirst({
      where: { tenant_id: tenantId, signature_request_id: request.id },
      select: { id: true },
    });
    if (existing) return;
    const [version, customer, controller] = await Promise.all([
      tx.privacyDeclarationTemplateVersion.findFirstOrThrow({
        where: {
          tenant_id: tenantId,
          id: request.privacy_template_version_id ?? '',
        },
      }),
      tx.customer.findFirstOrThrow({
        where: { tenant_id: tenantId, id: request.customer_id },
      }),
      tx.legalEntity.findFirst({
        where: { tenant_id: tenantId, id: request.legal_entity_id },
        select: { country_iso: true },
      }),
    ]);
    const reading = readSignedForm(
      readManifest(version.field_manifest),
      controlValues(request),
      evidence.formFields,
    );
    if (!reading.ok) {
      await this.raiseIntegrityAlert(tx, request, evidence, reading.problem);
      return;
    }
    const language = declarationLanguage(customer);
    const proof = this.proof(request, evidence);
    const results = await this.ledger.applyChoices(tx, {
      tenantId,
      controllerLegalEntityId: request.legal_entity_id,
      customer,
      origin: { source: 'SIGNATURE', signatureRequestId: request.id },
      sentAt: request.sent_at ?? request.created_at,
      signedAt: evidence.signedAt,
      templateVersionLabel: this.textVersionLabel(version),
      language,
      evidence: proof,
      choices: reading.choices,
    });
    await tx.customerPrivacyNoticeReceipt.create({
      data: {
        id: randomUUID(),
        tenant_id: tenantId,
        controller_legal_entity_id: request.legal_entity_id,
        customer_id: request.customer_id,
        template_version_id: version.id,
        notice_text_version: version.notice_text_version,
        notice_sha256: version.pdf_sha256,
        language,
        supplied_at: evidence.signedAt,
        source: 'SIGNATURE',
        delivery_channel: request.channel,
        signature_request_id: request.id,
        evidence: { ...proof, fields: this.fieldOutcomes(results) },
        retain_until: this.receiptRetainUntil(
          results,
          evidence.signedAt,
          controller?.country_iso,
        ),
      },
    });
    await this.emitSigned(tx, request, evidence);
  }

  /** Open while a grant from this request is active; the proof-chain stamp closes it when the last one ends. */
  private receiptRetainUntil(
    results: SignatureChoiceResult[],
    signedAt: Date,
    countryIso: string | null | undefined,
  ): Date | null {
    if (results.some((result) => result.outcome === 'GRANTED')) return null;
    return consentProofRetainUntil(signedAt, countryIso);
  }

  /** The consent text version a grant is stored under: the template's own, so the exact wording is provable. */
  private textVersionLabel(version: PrivacyDeclarationTemplateVersion): string {
    return version.consent_text_version;
  }

  /** Ids, hashes and signing facts (ADR-0049 §6.4 step 4): no form values. */
  private proof(
    request: SignatureRequest,
    evidence: SignatureEvidence,
  ): Prisma.InputJsonObject {
    return {
      signature_request_id: request.id,
      folder_id: request.external_folder_id,
      version_id: request.external_version_id,
      signed_pdf_sha256: evidence.signedPdf.sha256,
      evidence_json_sha256: evidence.evidence.sha256,
      signee: evidence.signeeName,
      signing_location: request.signing_location,
      client_name: request.signing_client_name,
    };
  }

  private fieldOutcomes(
    results: readonly SignatureChoiceResult[],
  ): Prisma.InputJsonArray {
    return results.map((result) => ({
      purpose: result.purpose,
      channel: result.channel,
      outcome: result.outcome,
    }));
  }

  /** Nothing is written to the ledger: the request keeps its evidence and carries an integrity alert (ADR-0049 §6.4). */
  private async raiseIntegrityAlert(
    tx: Prisma.TransactionClient,
    request: SignatureRequest,
    evidence: SignatureEvidence,
    problem: SignedFormProblem,
  ): Promise<void> {
    await this.transitions.annotate(tx, request, {
      type: 'INTEGRITY_ALERT',
      at: evidence.signedObservedAt,
      details: { reason: problem, source: 'PRIVACY_FORM' },
      data: {
        integrity_alert_at:
          request.integrity_alert_at ?? evidence.signedObservedAt,
      },
    });
    this.telemetry.metric(
      'integrity_alerts',
      request.connection_id,
      1,
      problem,
    );
    this.telemetry.alert('INTEGRITY_ALERT', request.connection_id, problem);
  }

  /** `customer_privacy_declaration.signed.v1`: ids only, no names and no values. */
  private async emitSigned(
    tx: Prisma.TransactionClient,
    request: SignatureRequest,
    evidence: SignatureEvidence,
  ): Promise<void> {
    await this.domainEvents.appendInTx(tx, {
      tenantId: request.tenant_id,
      siteId: request.site_id,
      entityId: request.customer_id,
      eventType: DOMAIN_EVENT_TYPES.customerPrivacyDeclarationSignedV1,
      occurrenceKey: buildDomainEventOccurrenceKey(
        DOMAIN_EVENT_TYPES.customerPrivacyDeclarationSignedV1,
        request.id,
      ),
      occurredAt: evidence.signedAt,
      traceId: this.requestContext.getTraceId() ?? request.id,
      payload: {
        signature_request_id: request.id,
        customer_id: request.customer_id,
        controller_legal_entity_id: request.legal_entity_id,
        template_version_id: request.privacy_template_version_id,
      },
    });
  }
}
