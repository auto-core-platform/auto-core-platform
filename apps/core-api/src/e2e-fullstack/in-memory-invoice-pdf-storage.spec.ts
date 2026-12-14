import type { INestApplication } from '@nestjs/common';
import { BUNDLED_DEMO_BRANDING_BUCKET } from '../document-branding/document-branding-asset-storage.js';
import { installInMemoryInvoicePdfStorage } from './in-memory-invoice-pdf-storage.js';

describe('installInMemoryInvoicePdfStorage branding reads', () => {
  const realRead = jest.fn();
  const brandingStorage = { readGeneration: realRead };
  const service = {
    renderer: {},
    storage: {},
    brandingStorage,
  };
  const app = {
    select: () => ({ get: () => service }),
  } as unknown as INestApplication;

  beforeAll(() => {
    installInMemoryInvoicePdfStorage(app);
  });

  it('passes the bundled demo bucket through to the real implementation', async () => {
    const bytes = Buffer.from('real demo logo');
    realRead.mockResolvedValueOnce(bytes);

    await expect(
      brandingStorage.readGeneration(
        BUNDLED_DEMO_BRANDING_BUCKET,
        'demo-workshop-logo.png',
        '1',
      ),
    ).resolves.toBe(bytes);
    expect(realRead).toHaveBeenCalledWith(
      BUNDLED_DEMO_BRANDING_BUCKET,
      'demo-workshop-logo.png',
      '1',
    );
  });

  it('returns the fixture bytes for test buckets', async () => {
    realRead.mockClear();

    const bytes = await brandingStorage.readGeneration('test-bucket', 'k', '1');

    expect(bytes.toString()).toBe('AUT-323 frozen logo fixture');
    expect(realRead).not.toHaveBeenCalled();
  });
});
