import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  Prisma,
  TyreDisposalConsentType,
  TyreSetDocumentKind,
  type TyreSet,
  type TyreSetDisposal,
  type TyreSetDocument,
} from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { MechanicMediaStorage } from '../mechanic/mechanic-media.storage.js';
import { NotificationCloudTasksService } from '../notifications/notification-cloud-tasks.service.js';
import { NotificationOutboxService } from '../notifications/notification-outbox.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { detectPurchaseDocumentType } from '../purchase/purchase-invoice-document.helpers.js';
import { resolveSiteTimeZone } from '../sales/helpers/invoice-number.helpers.js';
import { SiteContextService } from '../site/site-context.service.js';
import { wakeUpAfterCommit } from '../workshop/workshop-estimate-email-queue.js';
import type {
  DisposeTyreSetDto,
  TyreDisposalRecordDto,
  TyreDisposalResponseDto,
  TyreSetDocumentResponseDto,
} from './dto/tyre-disposal.dto.js';
import {
  buildDisposalConfirmation,
  disposalConfirmationUnreachable,
} from './tyre-disposal-confirmation.js';
import {
  addDays,
  assertConsentNotInFuture,
  assertDisposable,
  assertMayRevert,
  localDay,
  mayRevert,
  VERBAL_OBJECTION_DAYS,
} from './tyre-disposal.rules.js';
import {
  assertTyreStorageWrite,
  isTyreStorageManager,
} from './tyre-storage-access.js';
import { TyreStorageClock } from './tyre-storage.clock.js';
import { TyreStorageService } from './tyre-storage.service.js';

type Scope = { tenantId: string; siteId: string; userId: string | null };
type ScopedSet = { scope: Scope; set: TyreSet };

const notPending = () =>
  new ConflictException({
    code: 'TYRE_DISPOSAL_NOT_PENDING',
    message: 'No disposal is marked for this tyre set.',
  });

const alreadyPending = () =>
  new ConflictException({
    code: 'TYRE_DISPOSAL_ALREADY_PENDING',
    message: 'A disposal is already marked for this tyre set.',
  });

/**
 * Disposal of a stored tyre set (AUT-4168): the wheels belong to the customer, so it needs a reason and
 * consent. Written consent disposes at once; a verbal one is confirmed by e-mail and waits 14 days.
 */
@Injectable()
export class TyreDisposalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly clock: TyreStorageClock,
    private readonly storage: TyreStorageService,
    private readonly mediaStorage: MechanicMediaStorage,
    private readonly outbox: NotificationOutboxService,
    private readonly wakeUps: NotificationCloudTasksService,
  ) {}

  async dispose(id: string, dto: DisposeTyreSetDto) {
    const target = await this.loadSet(id);
    assertDisposable(target.set.status);
    const today = await this.today(target.scope);
    assertConsentNotInFuture(dto.consentDate, today);
    if (dto.consentType === TyreDisposalConsentType.WRITTEN) {
      return this.disposeWritten(target, dto);
    }
    await this.markForDisposal(target, dto, today);
    return this.storage.findOne(id);
  }

  /** Disposes of a set whose verbal consent has waited the full period without an objection. */
  async complete(id: string) {
    const { scope, set } = await this.loadSet(id);
    const pending = await this.findRecord(scope, id, 'PENDING');
    // A mark made while the set changed hands holds the previous owner's consent.
    if (!pending || pending.consent_customer_id !== set.customer_id) {
      throw notPending();
    }
    assertDisposable(set.status);
    const today = await this.today(scope);
    if (today < dayOf(pending.earliest_disposal_on)) {
      throw new UnprocessableEntityException({
        code: 'TYRE_DISPOSAL_WAITING',
        message: 'The objection period is still running.',
      });
    }
    if (!(await this.confirmationSent(pending))) {
      throw new UnprocessableEntityException({
        code: 'TYRE_DISPOSAL_CONFIRMATION_NOT_SENT',
        message: 'The confirmation to the customer was not sent.',
      });
    }
    return this.storage.dispose(id, pending.reason, async (tx) => {
      const claimed = await tx.tyreSetDisposal.updateMany({
        where: {
          id: pending.id,
          tenant_id: scope.tenantId,
          state: 'PENDING',
        },
        data: {
          state: 'DISPOSED',
          disposed_at: this.clock.now(),
          disposed_by_user_id: scope.userId,
        },
      });
      if (claimed.count === 0) throw notPending();
    });
  }

  /** The customer objected: the mark is lifted and the set stays in storage. */
  async object(id: string) {
    const { scope } = await this.loadSet(id);
    const lifted = await this.prisma.tyreSetDisposal.updateMany({
      where: { tenant_id: scope.tenantId, tyre_set_id: id, state: 'PENDING' },
      data: {
        state: 'OBJECTED',
        closed_at: this.clock.now(),
        closed_by_user_id: scope.userId,
      },
    });
    if (lifted.count === 0) throw notPending();
    return this.storage.findOne(id);
  }

  /** "Rückgängig" right after the disposal, or "Wieder aufnehmen" by the management. */
  async revert(id: string) {
    const { scope, set } = await this.loadSet(id);
    const event = await this.findDisposedEvent(scope, id);
    if (set.status !== 'DISPOSED' || !event) {
      throw new ConflictException({
        code: 'TYRE_SET_STATE_CHANGED',
        message: 'Only a disposed tyre set can be taken back.',
      });
    }
    const record = await this.findRecord(scope, id, 'DISPOSED');
    assertMayRevert(this.revertRequest(scope, record, event));
    const locationId = await this.existingRack(scope, event.from_location_id);
    return this.storage.revertDisposal(id, locationId, async (tx) => {
      await tx.tyreSetDisposal.updateMany({
        where: {
          tenant_id: scope.tenantId,
          tyre_set_id: id,
          state: 'DISPOSED',
        },
        data: {
          state: 'REVERTED',
          closed_at: this.clock.now(),
          closed_by_user_id: scope.userId,
        },
      });
    });
  }

  async get(id: string): Promise<TyreDisposalResponseDto> {
    const { scope, set } = await this.loadSet(id);
    const where = { tenant_id: scope.tenantId, tyre_set_id: id };
    const [record, documents] = await Promise.all([
      this.prisma.tyreSetDisposal.findFirst({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      this.prisma.tyreSetDocument.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 50,
      }),
    ]);
    const sent = record ? await this.confirmationState(record) : null;
    return {
      record: record ? toRecordDto(record, sent) : null,
      canComplete:
        record?.state === 'PENDING' &&
        sent === true &&
        (await this.today(scope)) >= dayOf(record.earliest_disposal_on),
      canRevert: await this.canRevert(scope, set, record),
      revertAsManager: isTyreStorageManager(this.tenantContext),
      documents: await Promise.all(
        documents.map((document) => this.toDocumentDto(document)),
      ),
    };
  }

  async uploadDocument(
    id: string,
    input: { file: Express.Multer.File | undefined; kind: string | undefined },
  ): Promise<TyreSetDocumentResponseDto> {
    const { scope } = await this.loadSet(id);
    const bytes = input.file?.buffer;
    const type = bytes ? detectPurchaseDocumentType(bytes) : null;
    const kind = Object.values(TyreSetDocumentKind).find(
      (value) => value === input.kind,
    );
    if (!bytes || !type || !kind) {
      throw new BadRequestException({
        code: 'TYRE_DOCUMENT_INVALID',
        message: 'Upload a PDF, JPEG or PNG and name its kind.',
      });
    }
    const objectId = randomUUID();
    const stored = await this.mediaStorage.uploadTyreSetDocument({
      tenantId: scope.tenantId,
      bytes,
      contentType: type.contentType,
      extension: type.extension,
      objectId,
    });
    try {
      const row = await this.prisma.tyreSetDocument.create({
        data: {
          id: objectId,
          tenant_id: scope.tenantId,
          tyre_set_id: id,
          kind,
          storage_bucket: stored.storageBucket,
          storage_key: stored.storageKey,
          mime_type: type.contentType,
          size_bytes: bytes.length,
          filename: documentName(input.file?.originalname, type.extension),
          uploaded_by_user_id: scope.userId,
        },
      });
      return await this.toDocumentDto(row);
    } catch (error) {
      await this.mediaStorage.deleteObjectIfExists(
        stored.storageBucket,
        stored.storageKey,
      );
      throw error;
    }
  }

  private async disposeWritten(
    { scope, set }: ScopedSet,
    dto: DisposeTyreSetDto,
  ) {
    const document = await this.prisma.tyreSetDocument.findFirst({
      where: {
        id: dto.documentId,
        tenant_id: scope.tenantId,
        tyre_set_id: set.id,
        kind: 'CONSENT',
      },
      select: { id: true },
    });
    if (!document) {
      throw new UnprocessableEntityException({
        code: 'TYRE_DISPOSAL_DOCUMENT_MISSING',
      });
    }
    const now = this.clock.now();
    return this.storage.dispose(set.id, dto.reason.trim(), async (tx) => {
      await tx.tyreSetDisposal.updateMany({
        where: {
          tenant_id: scope.tenantId,
          tyre_set_id: set.id,
          state: 'PENDING',
        },
        data: {
          state: 'CANCELLED',
          closed_at: now,
          closed_by_user_id: scope.userId,
        },
      });
      await tx.tyreSetDisposal.create({
        data: {
          ...recordData(scope, set, dto),
          state: 'DISPOSED',
          consent_document_id: document.id,
          disposed_at: now,
          disposed_by_user_id: scope.userId,
        },
      });
    });
  }

  /** Verbal consent: record it and send the confirmation in one transaction. */
  private async markForDisposal(
    { scope, set }: ScopedSet,
    dto: DisposeTyreSetDto,
    today: string,
  ): Promise<void> {
    if (await this.findRecord(scope, set.id, 'PENDING')) throw alreadyPending();
    const disposalFrom = addDays(today, VERBAL_OBJECTION_DAYS);
    const outboxId = await this.prisma
      .$transaction(async (tx) => {
        const message = await buildDisposalConfirmation(tx, {
          tenantId: scope.tenantId,
          siteId: scope.siteId,
          tyreSetId: set.id,
          consentDate: dto.consentDate,
          disposalFrom,
        });
        const queued = await this.outbox.enqueueInTx(
          tx,
          message,
          this.clock.now(),
        );
        if (queued.blocked) throw disposalConfirmationUnreachable();
        await tx.tyreSetDisposal.create({
          data: {
            ...recordData(scope, set, dto),
            state: 'PENDING',
            consent_time: dto.consentTime,
            consent_person_name: dto.personName?.trim(),
            consent_staff_name: dto.staffName?.trim(),
            earliest_disposal_on: new Date(`${disposalFrom}T00:00:00.000Z`),
            confirmation_outbox_id: queued.id,
          },
        });
        return queued.id;
      })
      .catch((error: unknown) => {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        ) {
          throw alreadyPending();
        }
        throw error;
      });
    await wakeUpAfterCommit(this.wakeUps, outboxId, scope.tenantId);
  }

  private async loadSet(id: string): Promise<ScopedSet> {
    assertTyreStorageWrite(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const userId = this.tenantContext.getAuthenticatedUser()?.userId ?? null;
    const set = await this.prisma.tyreSet.findFirst({
      where: { id, tenant_id: tenantId, site_id: siteId },
    });
    if (!set) throw new NotFoundException(`Tyre set ${id} not found`);
    return { scope: { tenantId, siteId, userId }, set };
  }

  private async today(scope: Scope): Promise<string> {
    const timeZone = await resolveSiteTimeZone(
      this.prisma,
      scope.tenantId,
      scope.siteId,
    );
    return localDay(this.clock.now(), timeZone);
  }

  private findRecord(scope: Scope, id: string, state: 'PENDING' | 'DISPOSED') {
    return this.prisma.tyreSetDisposal.findFirst({
      where: { tenant_id: scope.tenantId, tyre_set_id: id, state },
    });
  }

  private findDisposedEvent(scope: Scope, id: string) {
    return this.prisma.tyreSetEvent.findFirst({
      where: {
        tenant_id: scope.tenantId,
        tyre_set_id: id,
        event_type: 'DISPOSED',
      },
      orderBy: { occurred_at: 'desc' },
      select: {
        occurred_at: true,
        created_by_user_id: true,
        from_location_id: true,
      },
    });
  }

  /** Sets disposed of before AUT-4168 have no record; the ledger event answers for them. */
  private revertRequest(
    scope: Scope,
    record: TyreSetDisposal | null,
    event: { occurred_at: Date; created_by_user_id: string | null },
  ) {
    return {
      manager: isTyreStorageManager(this.tenantContext),
      userId: scope.userId,
      disposedByUserId: record?.disposed_by_user_id ?? event.created_by_user_id,
      disposedAt: record?.disposed_at ?? event.occurred_at,
      now: this.clock.now(),
    };
  }

  private async canRevert(
    scope: Scope,
    set: TyreSet,
    record: TyreSetDisposal | null,
  ): Promise<boolean> {
    if (set.status !== 'DISPOSED') return false;
    const event = await this.findDisposedEvent(scope, set.id);
    if (!event) return false;
    const current = record?.state === 'DISPOSED' ? record : null;
    return mayRevert(this.revertRequest(scope, current, event));
  }

  private async existingRack(
    scope: Scope,
    locationId: string | null,
  ): Promise<string | null> {
    if (!locationId) return null;
    const rack = await this.prisma.storageLocation.findFirst({
      where: {
        id: locationId,
        tenant_id: scope.tenantId,
        site_id: scope.siteId,
        type: 'customer_storage',
        deletedAt: null,
      },
      select: { id: true },
    });
    return rack?.id ?? null;
  }

  private async confirmationState(
    record: TyreSetDisposal,
  ): Promise<boolean | null> {
    if (record.consent_type !== 'VERBAL') return null;
    return this.confirmationSent(record);
  }

  private async confirmationSent(record: TyreSetDisposal): Promise<boolean> {
    if (!record.confirmation_outbox_id) return false;
    const row = await this.prisma.notificationOutbox.findFirst({
      where: {
        id: record.confirmation_outbox_id,
        tenant_id: record.tenant_id,
      },
      select: { status: true },
    });
    return row?.status === 'ACCEPTED';
  }

  private async toDocumentDto(
    document: TyreSetDocument,
  ): Promise<TyreSetDocumentResponseDto> {
    const url = await this.mediaStorage
      .generateSignedReadUrl(
        document.storage_bucket,
        document.storage_key,
        document.mime_type,
      )
      .catch(() => null);
    return {
      id: document.id,
      kind: document.kind,
      filename: document.filename,
      createdAt: document.createdAt.toISOString(),
      url,
    };
  }
}

const dayOf = (date: Date | null) => date?.toISOString().slice(0, 10) ?? '';

/** Display name only: base name, bounded length. */
function documentName(name: string | undefined, extension: string): string {
  const base = (name ?? '').split(/[\\/]/).pop()?.trim().slice(0, 120);
  return base || `document.${extension}`;
}

function recordData(scope: Scope, set: TyreSet, dto: DisposeTyreSetDto) {
  return {
    tenant_id: scope.tenantId,
    tyre_set_id: set.id,
    consent_customer_id: set.customer_id,
    reason: dto.reason.trim(),
    consent_type: dto.consentType,
    consent_date: new Date(`${dto.consentDate}T00:00:00.000Z`),
    requested_by_user_id: scope.userId,
  };
}

function toRecordDto(
  record: TyreSetDisposal,
  confirmationSent: boolean | null,
): TyreDisposalRecordDto {
  return {
    state: record.state,
    reason: record.reason,
    consentType: record.consent_type,
    consentDate: dayOf(record.consent_date),
    consentTime: record.consent_time,
    personName: record.consent_person_name,
    staffName: record.consent_staff_name,
    earliestDisposalOn: dayOf(record.earliest_disposal_on) || null,
    confirmationSent,
  };
}
