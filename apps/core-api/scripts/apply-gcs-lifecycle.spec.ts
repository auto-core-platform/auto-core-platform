import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

const mockSetMetadata = vi
  .fn<(metadata: unknown) => Promise<unknown>>()
  .mockResolvedValue([{}]);
const mockBucket = vi.fn().mockReturnValue({ setMetadata: mockSetMetadata });
const mockStorage = vi.fn().mockImplementation(function () {
  return {
    bucket: mockBucket,
  };
});

vi.doMock('@google-cloud/storage', () => ({
  Storage: mockStorage,
}));

const {
  applyGcsLifecycle,
  LIFECYCLE_RULES,
  EPHEMERAL_WEEKLY_REPORT_LIFECYCLE_RULE,
} = await import('./apply-gcs-lifecycle.js');

describe('applyGcsLifecycle', () => {
  const originalEnv = process.env;
  const mockExit = vi
    .spyOn(process, 'exit')
    .mockImplementation((code?: string | number | null) => {
      throw new Error(`process.exit called with code ${code}`);
    });

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  afterAll(() => {
    mockExit.mockRestore();
  });

  it('throws error when INVOICE_PDF_BUCKET is not set', async () => {
    delete process.env.INVOICE_PDF_BUCKET;
    delete process.env.GCP_CREDENTIALS;

    await expect(applyGcsLifecycle()).rejects.toThrow(
      'INVOICE_PDF_BUCKET environment variable is not set.',
    );

    expect(mockSetMetadata).not.toHaveBeenCalled();
  });

  it('applies the correct lifecycle rules to the bucket', async () => {
    process.env.INVOICE_PDF_BUCKET = 'test-invoice-bucket';
    delete process.env.GCP_CREDENTIALS;

    await applyGcsLifecycle();

    expect(mockBucket).toHaveBeenCalledWith('test-invoice-bucket');
    expect(mockSetMetadata).toHaveBeenCalledWith({
      lifecycle: { rule: LIFECYCLE_RULES },
    });
  });

  it('AUT-4346: never deletes archived documents by age, only the weekly reports', async () => {
    process.env.INVOICE_PDF_BUCKET = 'test-invoice-bucket';
    delete process.env.GCP_CREDENTIALS;

    await applyGcsLifecycle();

    const [calledMetadata] = mockSetMetadata.mock.calls[0] as [
      { lifecycle: { rule: typeof LIFECYCLE_RULES } },
    ];
    const { rule } = calledMetadata.lifecycle;

    expect(rule).toEqual([
      {
        action: { type: 'SetStorageClass', storageClass: 'COLDLINE' },
        condition: { age: 90 },
      },
      EPHEMERAL_WEEKLY_REPORT_LIFECYCLE_RULE,
    ]);
    expect(EPHEMERAL_WEEKLY_REPORT_LIFECYCLE_RULE).toMatchObject({
      condition: { matchesPrefix: ['ephemeral/weekly-reports/'] },
    });
  });

  it('initialises Storage with parsed GCP_CREDENTIALS when provided', async () => {
    process.env.INVOICE_PDF_BUCKET = 'test-bucket';
    const creds = { type: 'service_account', project_id: 'test-project' };
    process.env.GCP_CREDENTIALS = JSON.stringify(creds);

    await applyGcsLifecycle();

    expect(mockStorage).toHaveBeenCalledWith({ credentials: creds });
  });

  it('throws error when GCP_CREDENTIALS is invalid JSON', async () => {
    process.env.INVOICE_PDF_BUCKET = 'test-bucket';
    process.env.GCP_CREDENTIALS = 'not-valid-json';

    await expect(applyGcsLifecycle()).rejects.toThrow(
      'Failed to parse GCP_CREDENTIALS JSON',
    );
  });
});
