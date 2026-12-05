import type { Storage } from '@google-cloud/storage';
import { GcsObjectStorage } from './gcs-object-storage.js';

describe('GcsObjectStorage write options', () => {
  it('saves non-resumable with crc32c validation and no-store caching', async () => {
    const save = jest.fn().mockResolvedValue(undefined);
    const file = jest.fn().mockReturnValue({ save });
    const bucket = jest.fn().mockReturnValue({ file });
    const port = new GcsObjectStorage({ bucket } as unknown as Storage);
    const body = Buffer.from('x');

    await port.putObject({
      bucket: 'b',
      key: 'k',
      body,
      contentType: 'image/png',
    });

    expect(bucket).toHaveBeenCalledWith('b');
    expect(file).toHaveBeenCalledWith('k');
    expect(save).toHaveBeenCalledWith(body, {
      resumable: false,
      validation: 'crc32c',
      metadata: { contentType: 'image/png', cacheControl: 'private, no-store' },
    });
  });
});
