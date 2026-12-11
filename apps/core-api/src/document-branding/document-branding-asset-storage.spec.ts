import { createHash } from 'node:crypto';
import { Storage, type Bucket } from '@google-cloud/storage';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BUNDLED_DEMO_BRANDING_BUCKET,
  BUNDLED_DEMO_LOGO_GENERATION,
  BUNDLED_DEMO_LOGO_OBJECT_KEY,
  DocumentBrandingAssetStorage,
} from './document-branding-asset-storage.js';

function asBucket(stub: object): Bucket {
  return stub as Bucket;
}

describe('DocumentBrandingAssetStorage', () => {
  it('reads the bundled demo logo PNG from disk without calling GCS', async () => {
    const storage = new DocumentBrandingAssetStorage();
    const expectedPath = resolve(
      dirname(fileURLToPath(import.meta.url)),
      'assets',
      'demo-workshop-logo.png',
    );
    const expectedBytes = await readFile(expectedPath);
    const expectedSha256 = createHash('sha256')
      .update(expectedBytes)
      .digest('hex');

    const bytes = await storage.readGeneration(
      BUNDLED_DEMO_BRANDING_BUCKET,
      BUNDLED_DEMO_LOGO_OBJECT_KEY,
      BUNDLED_DEMO_LOGO_GENERATION,
    );

    expect(bytes.equals(expectedBytes)).toBe(true);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(
      expectedSha256,
    );
  });

  it('skips GCS deletion for the bundled demo branding bucket', async () => {
    const storage = new DocumentBrandingAssetStorage();

    await expect(
      storage.deleteGeneration(
        BUNDLED_DEMO_BRANDING_BUCKET,
        BUNDLED_DEMO_LOGO_OBJECT_KEY,
        BUNDLED_DEMO_LOGO_GENERATION,
      ),
    ).resolves.toBeUndefined();
  });

  describe('leftover handling (AUT-1991)', () => {
    const bytes = Buffer.from('logo-bytes');
    const md5 = createHash('md5').update(bytes).digest('base64');
    const params = {
      objectKey: 'assets/a.png',
      bytes,
      contentType: 'image/png',
    };
    const precondition = Object.assign(new Error('conditionNotMet'), {
      code: 412,
    });

    function setup(file: Record<string, jest.Mock>) {
      process.env.DOCUMENT_BRANDING_BUCKET = 'bucket-1';
      const fileFn = jest.fn().mockReturnValue(file);
      jest
        .spyOn(Storage.prototype, 'bucket')
        .mockReturnValue(asBucket({ file: fileFn }));
      return { storage: new DocumentBrandingAssetStorage(), fileFn };
    }
    afterEach(() => {
      jest.restoreAllMocks();
      delete process.env.DOCUMENT_BRANDING_BUCKET;
    });

    it('deletes the written object and rethrows when getMetadata fails after save', async () => {
      const failure = new Error('metadata unavailable');
      const file = {
        save: jest.fn().mockResolvedValue(undefined),
        getMetadata: jest.fn().mockRejectedValue(failure),
        delete: jest.fn().mockResolvedValue(undefined),
      };
      const { storage } = setup(file);

      await expect(storage.storeImmutable(params)).rejects.toBe(failure);
      expect(file.delete).toHaveBeenCalledWith({ ignoreNotFound: true });
    });

    it('adopts an identical existing object after a 412 without a second write', async () => {
      const file = {
        save: jest.fn().mockRejectedValue(precondition),
        getMetadata: jest
          .fn()
          .mockResolvedValue([{ md5Hash: md5, generation: 900 }]),
        delete: jest.fn(),
      };
      const { storage } = setup(file);

      await expect(storage.storeImmutableOrAdopt(params)).resolves.toEqual({
        bucket: 'bucket-1',
        generation: '900',
      });
      expect(file.save).toHaveBeenCalledTimes(1);
      expect(file.delete).not.toHaveBeenCalled();
    });

    it('replaces an existing object with different content', async () => {
      const file = {
        save: jest
          .fn()
          .mockRejectedValueOnce(precondition)
          .mockResolvedValueOnce(undefined),
        getMetadata: jest
          .fn()
          .mockResolvedValueOnce([{ md5Hash: 'other', generation: 900 }])
          .mockResolvedValueOnce([{ generation: 901 }]),
        delete: jest.fn().mockResolvedValue(undefined),
      };
      const { storage, fileFn } = setup(file);

      await expect(storage.storeImmutableOrAdopt(params)).resolves.toEqual({
        bucket: 'bucket-1',
        generation: '901',
      });
      expect(fileFn).toHaveBeenCalledWith('assets/a.png', {
        generation: '900',
      });
      expect(file.delete).toHaveBeenCalledWith({
        ifGenerationMatch: 900,
        ignoreNotFound: true,
      });
      expect(file.save).toHaveBeenCalledTimes(2);
    });

    it('rethrows non-412 save errors untouched', async () => {
      const failure = new Error('boom');
      const file = {
        save: jest.fn().mockRejectedValue(failure),
        getMetadata: jest.fn(),
        delete: jest.fn(),
      };
      const { storage } = setup(file);
      await expect(storage.storeImmutableOrAdopt(params)).rejects.toBe(failure);
      expect(file.getMetadata).not.toHaveBeenCalled();
    });

    it('deleteObjectIfPresent ignores missing objects and skips the demo bucket', async () => {
      const file = { delete: jest.fn().mockResolvedValue(undefined) };
      const { storage } = setup(file);
      await storage.deleteObjectIfPresent('bucket-1', 'assets/a.png');
      expect(file.delete).toHaveBeenCalledWith({ ignoreNotFound: true });
      file.delete.mockClear();
      await storage.deleteObjectIfPresent(BUNDLED_DEMO_BRANDING_BUCKET, 'x');
      expect(file.delete).not.toHaveBeenCalled();
    });
  });
});
