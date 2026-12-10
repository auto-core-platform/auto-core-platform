import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { InternalServerErrorException, Injectable } from '@nestjs/common';
import { Storage } from '@google-cloud/storage';
import { SideEffectGuard } from '../dry-run/side-effect-guard.js';

export const BUNDLED_DEMO_BRANDING_BUCKET = 'bundled-demo-branding';
export const BUNDLED_DEMO_LOGO_OBJECT_KEY = 'demo-workshop-logo.png';
export const BUNDLED_DEMO_LOGO_GENERATION = '1';

export function bundledDemoLogoPath(): string {
  return resolve(
    dirname(fileURLToPath(import.meta.url)),
    'assets',
    BUNDLED_DEMO_LOGO_OBJECT_KEY,
  );
}

function isPreconditionFailed(error: unknown): boolean {
  const e = error as {
    code?: unknown;
    response?: { statusCode?: unknown };
  } | null;
  return e?.code === 412 || e?.response?.statusCode === 412;
}

@Injectable()
export class DocumentBrandingAssetStorage {
  private readonly storage = new Storage();

  async storeImmutable(params: {
    objectKey: string;
    bytes: Buffer;
    contentType: string;
  }) {
    SideEffectGuard.assertAllowed('GCS_WRITE');
    const bucketName = this.requireBucketName();
    const file = this.storage.bucket(bucketName).file(params.objectKey);
    await file.save(params.bytes, {
      resumable: false,
      validation: 'crc32c',
      preconditionOpts: { ifGenerationMatch: 0 },
      metadata: {
        contentType: params.contentType,
        cacheControl: 'private, no-store',
      },
    });
    let metadata: { generation?: string | number };
    try {
      [metadata] = await file.getMetadata();
    } catch (error) {
      // The object was written but is not yet referenced anywhere: remove it
      // so a retry does not run into the ifGenerationMatch: 0 precondition.
      await file.delete({ ignoreNotFound: true }).catch(() => undefined);
      throw error;
    }
    if (!metadata.generation) {
      throw new InternalServerErrorException(
        'Storage did not return an immutable asset generation',
      );
    }
    return { bucket: bucketName, generation: String(metadata.generation) };
  }

  /**
   * Like storeImmutable, but tolerates a leftover object from an earlier
   * attempt under the same key: identical content is adopted, differing
   * content is replaced (exactly that generation) once.
   */
  async storeImmutableOrAdopt(params: {
    objectKey: string;
    bytes: Buffer;
    contentType: string;
  }): Promise<{ bucket: string; generation: string }> {
    try {
      return await this.storeImmutable(params);
    } catch (error) {
      if (!isPreconditionFailed(error)) throw error;
      const bucketName = this.requireBucketName();
      const [existing] = await this.storage
        .bucket(bucketName)
        .file(params.objectKey)
        .getMetadata();
      const expectedMd5 = createHash('md5')
        .update(params.bytes)
        .digest('base64');
      if (existing.md5Hash === expectedMd5 && existing.generation) {
        return { bucket: bucketName, generation: String(existing.generation) };
      }
      if (existing.generation) {
        await this.deleteGeneration(
          bucketName,
          params.objectKey,
          String(existing.generation),
        );
      }
      return this.storeImmutable(params);
    }
  }

  async deleteObjectIfPresent(bucketName: string, objectKey: string) {
    if (bucketName === BUNDLED_DEMO_BRANDING_BUCKET) {
      return;
    }
    await this.storage
      .bucket(bucketName)
      .file(objectKey)
      .delete({ ignoreNotFound: true });
  }

  private requireBucketName(): string {
    const bucketName = process.env.DOCUMENT_BRANDING_BUCKET?.trim();
    if (!bucketName) {
      throw new InternalServerErrorException(
        'DOCUMENT_BRANDING_BUCKET environment variable is not configured',
      );
    }
    return bucketName;
  }

  async readGeneration(
    bucketName: string,
    objectKey: string,
    generation: string,
  ) {
    if (
      bucketName === BUNDLED_DEMO_BRANDING_BUCKET &&
      objectKey === BUNDLED_DEMO_LOGO_OBJECT_KEY &&
      generation === BUNDLED_DEMO_LOGO_GENERATION
    ) {
      return readFile(bundledDemoLogoPath());
    }
    const [bytes] = await this.storage
      .bucket(bucketName)
      .file(objectKey, { generation })
      .download();
    return bytes;
  }

  async deleteGeneration(
    bucketName: string,
    objectKey: string,
    generation: string,
  ) {
    if (bucketName === BUNDLED_DEMO_BRANDING_BUCKET) {
      return;
    }
    await this.storage
      .bucket(bucketName)
      .file(objectKey, { generation })
      .delete({
        ifGenerationMatch: Number(generation),
        ignoreNotFound: true,
      });
  }
}
