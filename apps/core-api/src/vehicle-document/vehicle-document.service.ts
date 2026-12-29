import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Prisma, VehicleDocumentCategory } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  prepareDocumentFile,
  type VehicleDocumentUpload,
} from './vehicle-document-file.js';
import type { VehicleDocumentDto } from './vehicle-document.dto.js';
import { VehicleDocumentStorage } from './vehicle-document.storage.js';

/** Where a file belongs: always a vehicle, and the workshop order when it was added there. */
export type VehicleDocumentScope = {
  tenantId: string;
  vehicleId: string;
  workshopOrderId: string;
};

type StoredAt = { bucket: string; key: string };

const PERSON = { select: { firstName: true, lastName: true, email: true } };

const WITH_PEOPLE = { uploaded_by: PERSON, deleted_by: PERSON } as const;

type Person = {
  firstName: string | null;
  lastName: string | null;
  email: string;
} | null;

type Row = Prisma.VehicleDocumentGetPayload<{ include: typeof WITH_PEOPLE }>;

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
      where: {
        tenant_id: scope.tenantId,
        workshop_order_id: scope.workshopOrderId,
      },
      include: WITH_PEOPLE,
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
    const stored = await this.storage.store({
      tenantId: scope.tenantId,
      vehicleId: scope.vehicleId,
      documentId: id,
      extension: prepared.extension,
      bytes: prepared.bytes,
      contentType: prepared.mimeType,
    });
    try {
      const row = await this.prisma.vehicleDocument.create({
        data: {
          id,
          tenant_id: scope.tenantId,
          vehicle_id: scope.vehicleId,
          workshop_order_id: scope.workshopOrderId,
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
        include: WITH_PEOPLE,
      });
      return toDto(row);
    } catch (error) {
      await this.discard([stored]);
      throw error;
    }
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
      where: { ...this.where(scope, documentId), deleted_at: null },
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
   * so they are copied first; `change` writes the new places in its transaction, and the old objects go afterwards.
   * Deleted entries move too, they can still be restored.
   */
  async withFilesMoved<T>(
    target: VehicleDocumentScope,
    change: (
      repoint: (tx: Prisma.TransactionClient) => Promise<void>,
    ) => Promise<T>,
  ): Promise<T> {
    const moves = await this.copyToVehicle(target);
    let result: T;
    try {
      result = await change(async (tx) => {
        for (const { id, to } of moves) {
          await tx.vehicleDocument.updateMany({
            where: { id, tenant_id: target.tenantId },
            data: {
              vehicle_id: target.vehicleId,
              storage_bucket: to.bucket,
              storage_key: to.key,
            },
          });
        }
      });
    } catch (error) {
      await this.discard(moves.map((move) => move.to));
      throw error;
    }
    await this.discard(moves.map((move) => move.from));
    return result;
  }

  private async copyToVehicle(target: VehicleDocumentScope) {
    const { tenantId, vehicleId, workshopOrderId } = target;
    // An unknown vehicle gets no objects; the change itself refuses it.
    const vehicle = await this.prisma.vehicle.findFirst({
      where: { id: vehicleId, tenant_id: tenantId },
      select: { id: true },
    });
    if (!vehicle) return [];
    const rows = await this.prisma.vehicleDocument.findMany({
      where: {
        tenant_id: tenantId,
        workshop_order_id: workshopOrderId,
        vehicle_id: { not: vehicleId },
      },
    });
    const moves: { id: string; from: StoredAt; to: StoredAt }[] = [];
    try {
      for (const row of rows) {
        const from = { bucket: row.storage_bucket, key: row.storage_key };
        const to = await this.storage.store({
          tenantId,
          vehicleId,
          documentId: row.id,
          extension: row.mime_type === 'application/pdf' ? 'pdf' : 'jpg',
          bytes: await this.storage.read(from),
          contentType: row.mime_type,
        });
        moves.push({ id: row.id, from, to });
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
      where: { ...this.where(scope, documentId), ...state },
      data,
    });
    if (count === 0) throw documentNotFound();
  }

  private where(scope: VehicleDocumentScope, documentId: string) {
    return {
      id: documentId,
      tenant_id: scope.tenantId,
      workshop_order_id: scope.workshopOrderId,
    };
  }
}

function documentNotFound(): NotFoundException {
  return new NotFoundException({
    code: 'VEHICLE_DOCUMENT_NOT_FOUND',
    message: 'File not found. Reload the page.',
  });
}
