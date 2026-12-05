import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { createObjectStorage } from '../common/storage/object-storage.factory.js';
import type { ObjectStoragePort } from '../common/storage/object-storage.port.js';
import { SideEffectGuard } from '../dry-run/side-effect-guard.js';

export const REGISTRATION_INTAKE_BYTE_STORAGE = Symbol(
  'REGISTRATION_INTAKE_BYTE_STORAGE',
);

export interface RegistrationIntakeByteStorage {
  storePage(params: {
    tenantId: string;
    intakeId: string;
    page: number;
    bytes: Buffer;
    contentType: string;
  }): Promise<void>;
  deleteIntakePrefix(params: {
    tenantId: string;
    intakeId: string;
  }): Promise<void>;
  deleteTenantPrefix(tenantId: string): Promise<void>;
  intakeObjectPrefix(tenantId: string, intakeId: string): string;
}

@Injectable()
export class ObjectRegistrationIntakeByteStorage implements RegistrationIntakeByteStorage {
  constructor(
    private readonly storage: ObjectStoragePort = createObjectStorage(),
  ) {}

  intakeObjectPrefix(tenantId: string, intakeId: string): string {
    return `registration-intakes/${tenantId}/${intakeId}/`;
  }

  private resolveBucket(): string {
    const bucket =
      process.env.REGISTRATION_INTAKE_BUCKET?.trim() ||
      process.env.WORKSHOP_MEDIA_BUCKET?.trim() ||
      process.env.DOCUMENT_BRANDING_BUCKET?.trim();
    if (!bucket) {
      throw new InternalServerErrorException(
        'REGISTRATION_INTAKE_BUCKET environment variable is not configured',
      );
    }
    return bucket;
  }

  async storePage(params: {
    tenantId: string;
    intakeId: string;
    page: number;
    bytes: Buffer;
    contentType: string;
  }): Promise<void> {
    SideEffectGuard.assertAllowed('GCS_WRITE');
    const bucketName = this.resolveBucket();
    const objectKey = `${this.intakeObjectPrefix(params.tenantId, params.intakeId)}page-${params.page}`;
    await this.storage.putObject({
      bucket: bucketName,
      key: objectKey,
      body: params.bytes,
      contentType: params.contentType,
    });
  }

  async deleteIntakePrefix(params: {
    tenantId: string;
    intakeId: string;
  }): Promise<void> {
    SideEffectGuard.assertAllowed('GCS_WRITE');
    const bucketName = this.resolveBucket();
    const prefix = this.intakeObjectPrefix(params.tenantId, params.intakeId);
    await this.storage.deletePrefix({ bucket: bucketName, prefix });
  }

  async deleteTenantPrefix(tenantId: string): Promise<void> {
    SideEffectGuard.assertAllowed('GCS_WRITE');
    const bucketName = this.resolveBucket();
    const prefix = `registration-intakes/${tenantId}/`;
    await this.storage.deletePrefix({ bucket: bucketName, prefix });
  }
}
