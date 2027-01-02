import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ObjectStoragePort } from '../common/storage/object-storage.port.js';
import { ObjectRegistrationIntakeByteStorage } from './registration-intake-byte-storage.js';

const ENV_KEYS = [
  'REGISTRATION_INTAKE_BUCKET',
  'WORKSHOP_MEDIA_BUCKET',
  'DOCUMENT_BRANDING_BUCKET',
] as const;

function fakePort() {
  return {
    putObject: vi.fn().mockResolvedValue(undefined),
    getObject: vi.fn(),
    deleteObject: vi.fn(),
    deletePrefix: vi.fn().mockResolvedValue(undefined),
  } satisfies ObjectStoragePort;
}

describe('ObjectRegistrationIntakeByteStorage', () => {
  const saved = { ...process.env };

  beforeEach(() => {
    for (const key of ENV_KEYS) delete process.env[key];
  });
  afterEach(() => {
    process.env = { ...saved };
  });

  it('stores a page under registration-intakes/{tenant}/{intake}/page-N', async () => {
    process.env.REGISTRATION_INTAKE_BUCKET = 'intake-b';
    const port = fakePort();
    const bytes = Buffer.from('p');
    await new ObjectRegistrationIntakeByteStorage(port).storePage({
      tenantId: 't1',
      intakeId: 'i1',
      page: 2,
      bytes,
      contentType: 'image/jpeg',
    });
    expect(port.putObject).toHaveBeenCalledWith({
      bucket: 'intake-b',
      key: 'registration-intakes/t1/i1/page-2',
      body: bytes,
      contentType: 'image/jpeg',
    });
  });

  it('falls back from the intake bucket to media, then branding bucket', async () => {
    process.env.DOCUMENT_BRANDING_BUCKET = 'brand-b';
    const port = fakePort();
    const storage = new ObjectRegistrationIntakeByteStorage(port);
    await storage.deleteTenantPrefix('t1');
    expect(port.deletePrefix).toHaveBeenLastCalledWith({
      bucket: 'brand-b',
      prefix: 'registration-intakes/t1/',
    });
    process.env.WORKSHOP_MEDIA_BUCKET = 'media-b';
    await storage.deleteIntakePrefix({ tenantId: 't1', intakeId: 'i1' });
    expect(port.deletePrefix).toHaveBeenLastCalledWith({
      bucket: 'media-b',
      prefix: 'registration-intakes/t1/i1/',
    });
  });

  it('fails when no bucket is configured', async () => {
    await expect(
      new ObjectRegistrationIntakeByteStorage(fakePort()).deleteTenantPrefix(
        't1',
      ),
    ).rejects.toThrow('REGISTRATION_INTAKE_BUCKET');
  });
});
