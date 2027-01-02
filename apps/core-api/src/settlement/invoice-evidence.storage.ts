import {
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { createObjectStorage } from '../common/storage/object-storage.factory.js';
import type { ObjectStoragePort } from '../common/storage/object-storage.port.js';
import { SideEffectGuard } from '../dry-run/side-effect-guard.js';

/**
 * AUT-4237: the proof of a bad debt. A booking voucher, kept for the statutory period, so it lies outside the
 * vehicle prefix that is removed with a vehicle.
 */
@Injectable()
export class InvoiceEvidenceStorage {
  private cached?: ObjectStoragePort;

  private get objects(): ObjectStoragePort {
    this.cached ??= createObjectStorage();
    return this.cached;
  }

  async store(params: {
    tenantId: string;
    invoiceId: string;
    writeOffId: string;
    extension: string;
    bytes: Buffer;
    contentType: string;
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
    const key = `tenants/${params.tenantId}/invoices/${params.invoiceId}/bad-debt/${params.writeOffId}.${params.extension}`;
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
