import { ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import type { Prisma, VehicleDocumentCategory } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockWorkshopOrderForUpdate } from '../workshop/workshop-check-in-lock.helpers.js';
import {
  prepareDocumentFile,
  type VehicleDocumentUpload,
} from './vehicle-document-file.js';
import type { VehicleDocumentDto } from './vehicle-document.dto.js';
import { documentNotFound } from './vehicle-document.errors.js';
import { VehicleDocumentStorage } from './vehicle-document.storage.js';

/** The files as seen from a workshop order: its own ones, plus those added at its vehicle. */
export type VehicleDocumentOrderScope = {
  tenantId: string;
  vehicleId: string;
  workshopOrderId: string;
};

/** The files as seen from the vehicle: its own ones, plus those of orders at sites the user may read. */
export type VehicleDocumentFileScope = {
  tenantId: string;
  vehicleId: string;
  siteIds: string[];
};

export type VehicleDocumentScope =
  VehicleDocumentOrderScope | VehicleDocumentFileScope;

type StoredAt = { bucket: string; key: string };

type Move = {
  id: string;
  from: StoredAt;
  to: StoredAt;
  holderCustomerId: string | null;
};

/** How often a change that ran into a parallel one starts over before it gives up. */
const ATTEMPTS = 3;

/** A file of the order appeared or moved between the copy and the transaction. */
class FilesChanged extends Error {}

const PERSON = { select: { firstName: true, lastName: true, email: true } };

const WITH_CONTEXT = {
  uploaded_by: PERSON,
  deleted_by: PERSON,
  workshop_order: { select: { order_number: true } },
  vehicle: { select: { customer_id: true } },
} as const;

type Person = {
  firstName: string | null;
  lastName: string | null;
  email: string;
} | null;

type NewDocument = Omit<
  Prisma.VehicleDocumentUncheckedCreateInput,
  'tenant_id' | 'vehicle_id' | 'workshop_order_id' | 'holder_customer_id'
>;

type Row = Prisma.VehicleDocumentGetPayload<{ include: typeof WITH_CONTEXT }>;

function personName(person: Person): string | null {
  if (!person) return null;
  const name = [person.firstName, person.lastName].filter(Boolean).join(' ');
  return name || person.email;
}

function toDto(row: Row): VehicleDocumentDto {
  return {
    id: row.id,
    category: row.category,
    fileName: row.file_name,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    uploadedAt: row.createdAt,
    uploadedBy: personName(row.uploaded_by),
    deletedAt: row.deleted_at,
    deletedBy: personName(row.deleted_by),
    workshopOrderId: row.workshop_order_id,
    workshopOrderNumber: row.workshop_order?.order_number ?? null,
    previousHolder:
      row.holder_customer_id !== null &&
      row.holder_customer_id !== row.vehicle.customer_id,
  };
}

/** The shared file store of a vehicle (AUT-4038). The caller has checked that the scope is visible to the user. */
@Injectable()
export class VehicleDocumentService {
  private readonly logger = new Logger(VehicleDocumentService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(VehicleDocumentStorage)
    private readonly storage: VehicleDocumentStorage,
  ) {}

  /** Newest first; deleted entries stay listed with who and when, so they can be restored. */
  async list(scope: VehicleDocumentScope): Promise<VehicleDocumentDto[]> {
    const rows = await this.prisma.vehicleDocument.findMany({
      where: visible(scope),
      include: WITH_CONTEXT,
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(toDto);
  }

  async upload(
    scope: VehicleDocumentScope,
    actorUserId: string,
    file: VehicleDocumentUpload,
    category: VehicleDocumentCategory | undefined,
  ): Promise<VehicleDocumentDto> {
    const prepared = await prepareDocumentFile(file);
    const id = randomUUID();
    let { vehicleId } = scope;
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      const stored = await this.storage.store({
        tenantId: scope.tenantId,
        vehicleId,
        documentId: id,
        extension: prepared.extension,
        bytes: prepared.bytes,
        contentType: prepared.mimeType,
      });
      let written: Row | { movedTo: string };
      try {
        written = await this.write(
          { ...scope, vehicleId },
          {
            id,
            category:
              category ??
              (prepared.mimeType === 'image/jpeg' ? 'PHOTO' : 'OTHER'),
            file_name: prepared.fileName,
            mime_type: prepared.mimeType,
            size_bytes: prepared.bytes.length,
            storage_bucket: stored.bucket,
            storage_key: stored.key,
            uploaded_by_user_id: actorUserId,
          },
        );
      } catch (error) {
        await this.discard([stored]);
        throw error;
      }
      if (!('movedTo' in written)) return toDto(written);
      await this.discard([stored]);
      vehicleId = written.movedTo;
    }
    throw moveConflict();
  }

  /** A file added at the vehicle has no order to follow. */
  private async write(
    scope: VehicleDocumentScope,
    data: NewDocument,
  ): Promise<Row | { movedTo: string }> {
    if ('workshopOrderId' in scope) return this.writeForOrder(scope, data);
    const { tenantId, vehicleId } = scope;
    const vehicle = await this.prisma.vehicle.findFirstOrThrow({
      where: { id: vehicleId, tenant_id: tenantId },
      select: { customer_id: true },
    });
    return this.prisma.vehicleDocument.create({
      data: {
        ...data,
        tenant_id: tenantId,
        vehicle_id: vehicleId,
        holder_customer_id: vehicle.customer_id,
      },
      include: WITH_CONTEXT,
    });
  }

  /**
   * Writes the row under the order lock, so a vehicle change either sees it or has already happened. In that case
   * nothing is written and the file has to be stored under the new vehicle.
   */
  private writeForOrder(
    scope: VehicleDocumentOrderScope,
    data: NewDocument,
  ): Promise<Row | { movedTo: string }> {
    const { tenantId, vehicleId, workshopOrderId } = scope;
    return this.prisma.$transaction(async (tx) => {
      await lockWorkshopOrderForUpdate(tx, tenantId, workshopOrderId);
      const order = await tx.workshopOrder.findFirstOrThrow({
        where: { id: workshopOrderId, tenant_id: tenantId },
        select: {
          vehicle_id: true,
          vehicle: { select: { customer_id: true } },
        },
      });
      if (order.vehicle_id !== vehicleId) return { movedTo: order.vehicle_id };
      return tx.vehicleDocument.create({
        data: {
          ...data,
          tenant_id: tenantId,
          vehicle_id: vehicleId,
          workshop_order_id: workshopOrderId,
          holder_customer_id: order.vehicle.customer_id,
        },
        include: WITH_CONTEXT,
      });
    });
  }

  async setCategory(
    scope: VehicleDocumentScope,
    documentId: string,
    category: VehicleDocumentCategory,
  ): Promise<void> {
    await this.update(scope, documentId, { deleted_at: null }, { category });
  }

  async remove(
    scope: VehicleDocumentScope,
    documentId: string,
    actorUserId: string,
  ): Promise<void> {
    await this.update(
      scope,
      documentId,
      { deleted_at: null },
      { deleted_at: new Date(), deleted_by_user_id: actorUserId },
    );
  }

  async restore(
    scope: VehicleDocumentScope,
    documentId: string,
  ): Promise<void> {
    await this.update(
      scope,
      documentId,
      { deleted_at: { not: null } },
      { deleted_at: null, deleted_by_user_id: null },
    );
  }

  async content(
    scope: VehicleDocumentScope,
    documentId: string,
  ): Promise<{ bytes: Buffer; mimeType: string; fileName: string }> {
    const row = await this.prisma.vehicleDocument.findFirst({
      where: { ...visible(scope), id: documentId, deleted_at: null },
    });
    if (!row) throw documentNotFound();
    const bytes = await this.storage.read({
      bucket: row.storage_bucket,
      key: row.storage_key,
    });
    return { bytes, mimeType: row.mime_type, fileName: row.file_name };
  }

  /**
   * Takes an order's files along to another vehicle (AUT-4038). The objects lie below the vehicle's media prefix,
   * so they are copied first; `change` writes the new places in its transaction with `repoint`. The old objects go
   * only once that was committed, otherwise the copies go. Deleted entries move too, they can still be restored.
   */
  async withFilesMoved<T>(
    target: VehicleDocumentOrderScope,
    change: (
      repoint: (tx: Prisma.TransactionClient) => Promise<void>,
    ) => Promise<T>,
  ): Promise<T> {
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      const moves = await this.copyToVehicle(target);
      let repointed = false;
      let result: T;
      try {
        result = await change(async (tx) => {
          await this.repoint(tx, target, moves);
          repointed = true;
        });
      } catch (error) {
        await this.discard(moves.map((move) => move.to));
        if (error instanceof FilesChanged) continue;
        throw error;
      }
      await this.discard(
        moves.map((move) => (repointed ? move.from : move.to)),
      );
      return result;
    }
    throw moveConflict();
  }

  /** Runs under the order lock: every file left on another vehicle must be one of the copies. */
  private async repoint(
    tx: Prisma.TransactionClient,
    target: VehicleDocumentOrderScope,
    moves: Move[],
  ): Promise<void> {
    const rows = await tx.vehicleDocument.findMany({
      where: elsewhere(target),
      select: { id: true, storage_key: true },
    });
    const copied = new Map(moves.map((move) => [move.id, move]));
    for (const row of rows) {
      const move = copied.get(row.id);
      if (move?.from.key !== row.storage_key) throw new FilesChanged();
      await tx.vehicleDocument.updateMany({
        where: { id: row.id, tenant_id: target.tenantId },
        data: {
          vehicle_id: target.vehicleId,
          storage_bucket: move.to.bucket,
          storage_key: move.to.key,
          holder_customer_id: move.holderCustomerId,
        },
      });
    }
  }

  private async copyToVehicle(
    target: VehicleDocumentOrderScope,
  ): Promise<Move[]> {
    const { tenantId, vehicleId } = target;
    // An unknown vehicle gets no objects; the change itself refuses it.
    const vehicle = await this.prisma.vehicle.findFirst({
      where: { id: vehicleId, tenant_id: tenantId },
      select: { customer_id: true },
    });
    if (!vehicle) return [];
    const rows = await this.prisma.vehicleDocument.findMany({
      where: elsewhere(target),
    });
    const moves: Move[] = [];
    try {
      for (const row of rows) {
        const from = { bucket: row.storage_bucket, key: row.storage_key };
        const to = await this.storage.store({
          tenantId,
          vehicleId,
          // A key of its own: a parallel change must never remove another one's copy.
          documentId: `${row.id}-${randomUUID()}`,
          extension: row.mime_type === 'application/pdf' ? 'pdf' : 'jpg',
          bytes: await this.storage.read(from),
          contentType: row.mime_type,
        });
        moves.push({
          id: row.id,
          from,
          to,
          holderCustomerId: vehicle.customer_id,
        });
      }
    } catch (error) {
      await this.discard(moves.map((move) => move.to));
      throw error;
    }
    return moves;
  }

  /** A leftover object is only logged; it must not turn a finished or refused change into another error. */
  private async discard(objects: StoredAt[]): Promise<void> {
    for (const object of objects) {
      await this.storage.remove(object).catch((error: unknown) => {
        this.logger.warn(`Could not remove ${object.key}: ${String(error)}`);
      });
    }
  }

  private async update(
    scope: VehicleDocumentScope,
    documentId: string,
    state: Prisma.VehicleDocumentWhereInput,
    data: Prisma.VehicleDocumentUncheckedUpdateManyInput,
  ): Promise<void> {
    const { count } = await this.prisma.vehicleDocument.updateMany({
      where: { ...editable(scope), id: documentId, ...state },
      data,
    });
    if (count === 0) throw documentNotFound();
  }
}

/** What the scope lists and serves. */
function visible(
  scope: VehicleDocumentScope,
): Prisma.VehicleDocumentWhereInput {
  const { tenantId, vehicleId } = scope;
  if ('workshopOrderId' in scope) {
    return {
      tenant_id: tenantId,
      OR: [
        { workshop_order_id: scope.workshopOrderId },
        // Deleted files of the vehicle are restored there, not at an order.
        { vehicle_id: vehicleId, workshop_order_id: null, deleted_at: null },
      ],
    };
  }
  return {
    tenant_id: tenantId,
    vehicle_id: vehicleId,
    OR: [
      { workshop_order_id: null },
      { workshop_order: { is: { site_id: { in: scope.siteIds } } } },
    ],
  };
}

/** What the scope may change: an order only its own files. */
function editable(
  scope: VehicleDocumentScope,
): Prisma.VehicleDocumentWhereInput {
  if (!('workshopOrderId' in scope)) return visible(scope);
  return {
    tenant_id: scope.tenantId,
    workshop_order_id: scope.workshopOrderId,
  };
}

/** The files of the order that are not on the target vehicle yet. */
function elsewhere(target: VehicleDocumentOrderScope) {
  return {
    tenant_id: target.tenantId,
    workshop_order_id: target.workshopOrderId,
    vehicle_id: { not: target.vehicleId },
  };
}

function moveConflict(): ConflictException {
  return new ConflictException({
    code: 'VEHICLE_DOCUMENT_MOVE_CONFLICT',
    message: 'The files changed at the same time. Please try again.',
  });
}
