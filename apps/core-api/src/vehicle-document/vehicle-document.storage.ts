import {
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { createObjectStorage } from '../common/storage/object-storage.factory.js';
import type { ObjectStoragePort } from '../common/storage/object-storage.port.js';
import { SideEffectGuard } from '../dry-run/side-effect-guard.js';

/** The bytes of the shared vehicle file store, and reading the intake and task photos shown next to them. */
@Injectable()
export class VehicleDocumentStorage {
  private cached?: ObjectStoragePort;

  private get objects(): ObjectStoragePort {
    this.cached ??= createObjectStorage();
    return this.cached;
  }

  /**
   * Below the vehicle's media prefix, so deleting the vehicle and the tenant purge
   * (`purge:tenant-vehicle-media`) remove these objects too.
   */
  async store(params: {
    tenantId: string;
    vehicleId: string;
    documentId: string;
    extension: string;
    bytes: Buffer;
    contentType: string;
    /** Sub-folder below the vehicle's media prefix. */
    folder?: string;
  }): Promise<{ bucket: string; key: string }> {
    SideEffectGuard.assertAllowed('GCS_WRITE');
    const bucket =
      process.env.VEHICLE_MEDIA_BUCKET?.trim() ||
      process.env.WORKSHOP_MEDIA_BUCKET?.trim();
    if (!bucket) {
      throw new InternalServerErrorException(
        'Set VEHICLE_MEDIA_BUCKET or WORKSHOP_MEDIA_BUCKET.',
      );
    }
    const key = `tenants/${params.tenantId}/vehicles/${params.vehicleId}/media/${params.folder ?? 'documents'}/${params.documentId}.${params.extension}`;
    await this.objects.putObject({
      bucket,
      key,
      body: params.bytes,
      contentType: params.contentType,
    });
    return { bucket, key };
  }

  async read(location: { bucket: string; key: string }): Promise<Buffer> {
    const object = await this.objects.getObject(location);
    if (!object) {
      throw new NotFoundException({
        code: 'VEHICLE_DOCUMENT_NOT_FOUND',
        message: 'File not found. Reload the page.',
      });
    }
    return object.body;
  }

  async remove(location: { bucket: string; key: string }): Promise<void> {
    SideEffectGuard.assertAllowed('GCS_WRITE');
    await this.objects.deleteObject(location);
  }
}
