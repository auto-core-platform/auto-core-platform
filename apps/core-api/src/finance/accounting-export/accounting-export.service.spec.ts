import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
  ConflictException,
  ForbiddenException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

const SMALL_LIMITS = { maxCsvBytes: 100, maxDocumentsPerRun: 2 };
const mockSerialize = jest.fn<(input: unknown) => unknown>();
const mockFlatten = jest.fn<(candidates: unknown[]) => unknown[]>();
const mockCollectBlockers = jest.fn<(candidates: unknown[]) => unknown[]>();
const mockLoadCandidates =
  jest.fn<(...args: unknown[]) => Promise<unknown[]>>();

jest.unstable_mockModule('../../site/site.authorization.js', () => ({
  requireActiveCurrentUser: async () => ({ id: 'user-1' }),
}));
const mockAssertCompleteScope =
  jest.fn<(...args: unknown[]) => Promise<void>>();
jest.unstable_mockModule('./accounting-export-scope.js', () => ({
  listAccountingExportSites: async () => [{ id: 'site-1' }],
  assertCompleteAccountingExportScope: mockAssertCompleteScope,
}));
jest.unstable_mockModule('./accounting-export-period.js', () => ({
  assertValidExportDateRange: (from: string, to: string) => ({
    dateFrom: new Date(from),
    dateTo: new Date(to),
  }),
  assertClosedExportPeriod: () => undefined,
  rangesOverlap: () => false,
  buildExportDocumentDateFilter: () => ({}),
  buildExportInstantFilter: () => ({}),
}));
jest.unstable_mockModule('./accounting-export-hash.js', () => ({
  hashAccountingExportRequest: () => 'request-hash',
  computePreviewHash: () => 'preview-hash',
  computeSnapshotHash: () => 'snapshot-hash',
}));
jest.unstable_mockModule('./accounting-export-candidates.js', () => ({
  loadAccountingExportCandidates: mockLoadCandidates,
  loadTenantOwnershipBlockers: async () => [],
  flattenBookingRows: mockFlatten,
  collectUniqueBlockers: mockCollectBlockers,
  buildManifestDocuments: () => [],
  computeSignedTotals: () => ({}),
}));
const filenameInputs: unknown[] = [];
jest.unstable_mockModule('./accounting-export-serializer.registry.js', () => ({
  exportProfileCanGenerate: () => true,
  buildAccountingExportFilenameForRun: () => 'run.csv',
  resolveAccountingExportSerializer: () => ({
    limits: SMALL_LIMITS,
    serialize: mockSerialize,
    buildFilename: (input: unknown) => {
      filenameInputs.push(input);
      return 'new-run.csv';
    },
  }),
}));

const { AccountingExportService } =
  await import('./accounting-export.service.js');

const profile = {
  version: 3,
  profile_code: 'ACP-DATEV-DE-SKR03-1',
  format_version: 'v1',
  chart: 'SKR03',
  account_length: 4,
  advisor_number: null,
  client_number: null,
  fiscal_year_start_month: 1,
  default_debtor_account: '10000',
  serializer_params: {},
  is_enabled: true,
};

const dto = {
  legalEntityId: 'le-1',
  dateFrom: '2025-01-01',
  dateTo: '2025-01-31',
  previewHash: 'preview-hash',
  profileVersion: 3,
  idempotencyKey: 'idem-1',
  acknowledgeOverlap: false,
};

const existingRow = {
  id: 'run-1',
  legal_entity_id: 'le-1',
  site_ids: ['site-1'],
  date_from: new Date('2025-01-01'),
  date_to: new Date('2025-01-31'),
  file_sha256: 'sha',
  document_count: 1,
  row_count: 1,
  createdAt: new Date('2025-02-01T00:00:00.000Z'),
  profile_snapshot: { profileCode: 'ACP-DATEV-DE-SKR03-1' },
  request_hash: 'request-hash',
  file_name: 'new-run.csv',
};

function p2002() {
  return new Prisma.PrismaClientKnownRequestError('dup', {
    code: 'P2002',
    clientVersion: 'test',
  });
}

type Fn = (...args: unknown[]) => Promise<unknown>;

function buildService(createImpl: Fn = async () => existingRow) {
  const accountingExport = {
    findFirst: jest.fn<Fn>(),
    findMany: jest.fn<Fn>(async () => []),
  };
  const tx = {
    financeSettings: { findFirst: async () => ({ lock_date: null }) },
    legalEntityFinanceSettings: {
      findFirst: async () => ({ lock_date: null }),
    },
    legalEntityAccountingProfile: { findFirst: async () => profile },
    legalEntity: { findFirst: async () => ({ name: 'Müller & Söhne GmbH' }) },
    accountingExport: {
      create: jest.fn<Fn>(createImpl),
      aggregate: jest.fn<Fn>(async () => ({ _max: { file_sequence: 1 } })),
      findMany: jest.fn<Fn>(async () => []),
    },
    $queryRaw: jest.fn<Fn>(async () => []),
    auditLog: { create: jest.fn<Fn>(async () => ({})) },
  };
  const prisma = {
    legalEntity: { findFirst: async () => ({ id: 'le-1' }) },
    financeSettings: {
      findFirst: async () => ({ lock_date: null, fiscal_year_start_month: 1 }),
    },
    legalEntityFinanceSettings: {
      findFirst: async () => ({ lock_date: null }),
    },
    legalEntityAccountingProfile: { findFirst: async () => profile },
    site: {
      findMany: async () => [
        { id: 'site-1', code: 'MAIN', name: 'Main', is_active: true },
      ],
    },
    siteMembership: { findMany: async () => [{ site_id: 'site-1' }] },
    accountingExport,
    auditLog: { create: jest.fn<Fn>(async () => ({})) },
    $transaction: async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx),
  };
  const tenantContext = {
    getTenantId: async () => 'tenant-1',
    getAuthenticatedUser: () => ({ email: 'a@b.c', role: 'ADMIN' }),
  };
  const service = new AccountingExportService(
    prisma as never,
    tenantContext as never,
  );
  return { service, accountingExport, tx };
}

describe('AccountingExportService.generate (characterisation)', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    mockCollectBlockers.mockReturnValue([]);
    mockLoadCandidates.mockResolvedValue([{ blockers: [] }]);
    mockFlatten.mockReturnValue([{}]);
    mockSerialize.mockReturnValue({
      bytes: Buffer.from('x'),
      sha256: 'sha',
      byteLength: 1,
      rowCount: 1,
    });
  });

  it('replays the raced export when P2002 hits and the hash matches', async () => {
    const { service, accountingExport } = buildService(async () => {
      throw p2002();
    });
    accountingExport.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(existingRow);

    await expect(service.generate(dto as never)).resolves.toEqual({
      id: 'run-1',
      filename: 'new-run.csv',
      dateFrom: '2025-01-01',
      dateTo: '2025-01-31',
      sha256: 'sha',
      documentCount: 1,
      rowCount: 1,
      leftOutCount: 0,
      createdAt: '2025-02-01T00:00:00.000Z',
    });
  });

  it('rejects unauthorized idempotency replay and hash conflict with 403 before 409 (S24)', async () => {
    const { service, accountingExport } = buildService();
    mockAssertCompleteScope.mockRejectedValue(
      new ForbiddenException({ code: 'EXPORT_SCOPE_INCOMPLETE' }),
    );
    accountingExport.findFirst.mockResolvedValueOnce({
      ...existingRow,
      request_hash: 'different-hash',
    });

    await expect(service.generate(dto as never)).rejects.toThrow(
      ForbiddenException,
    );

    accountingExport.findFirst.mockResolvedValueOnce(existingRow);
    await expect(service.generate(dto as never)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('writes the calculated period into the generated audit row (AUT-2594)', async () => {
    const { service, tx } = buildService();

    await service.generate(dto);

    expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        entity_type: 'AccountingExport',
        after: expect.objectContaining({
          event: 'accounting_export.generated',
          dateFrom: '2025-01-01',
          dateTo: '2025-01-31',
        }),
      }),
    });
  });

  it('AUT-2596: stores the readable file name with the next running number of the legal entity', async () => {
    filenameInputs.length = 0;
    const { service, accountingExport, tx } = buildService();
    accountingExport.findFirst.mockResolvedValue(null);

    await service.generate(dto);

    expect(filenameInputs).toEqual([
      expect.objectContaining({
        legalEntityName: 'Müller & Söhne GmbH',
        sequence: 2,
      }),
    ]);
    expect(tx.accountingExport.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        file_name: 'new-run.csv',
        file_sequence: 2,
      }),
    });
  });

  it('returns EXPORT_IDEMPOTENCY_CONFLICT when the raced export has another hash', async () => {
    const { service, accountingExport } = buildService(async () => {
      throw p2002();
    });
    accountingExport.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...existingRow, request_hash: 'other' });

    const error = await service.generate(dto as never).catch((e) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: 'EXPORT_IDEMPOTENCY_CONFLICT',
    });
  });

  it('rethrows P2002 when no raced export is found', async () => {
    const error = p2002();
    const { service, accountingExport } = buildService(async () => {
      throw error;
    });
    accountingExport.findFirst.mockResolvedValue(null);

    await expect(service.generate(dto as never)).rejects.toBe(error);
  });

  it.each([
    [
      'document count above maxDocumentsPerRun',
      () => {
        mockLoadCandidates.mockResolvedValue([
          { blockers: [] },
          { blockers: [] },
          { blockers: [] },
        ]);
      },
      'Export range exceeds the maximum document count.',
    ],
    [
      'encoded CSV above maxCsvBytes',
      () => {
        mockSerialize.mockReturnValue({
          bytes: Buffer.from('x'),
          sha256: 'sha',
          byteLength: SMALL_LIMITS.maxCsvBytes + 1,
          rowCount: 1,
        });
      },
      'Encoded CSV exceeds the maximum export size.',
    ],
  ])(
    'rejects %s with EXPORT_RANGE_TOO_LARGE',
    async (_name, arrange, message) => {
      const { service, accountingExport, tx } = buildService();
      accountingExport.findFirst.mockResolvedValue(null);
      arrange();

      const error = await service.generate(dto as never).catch((e) => e);
      expect((error as { getResponse(): unknown }).getResponse()).toEqual({
        code: 'EXPORT_RANGE_TOO_LARGE',
        message,
      });
      expect(tx.accountingExport.create).not.toHaveBeenCalled();
    },
  );
});

describe('AccountingExportService.download', () => {
  it('AUT-4864: returns the stored bytes of a run written in the earlier DATEV form', async () => {
    mockSerialize.mockClear();
    const { service, accountingExport } = buildService();
    // Header and row as ACP wrote them before AUT-4864, with a Windows-1252 umlaut (0xFC).
    const storedBytes = Buffer.from(
      '"EXTF";700;21;"Buchungsstapel";13;202612051000005;;"ACP";;;12345;1;20260101;4;20261001;20261031;"ACP Export 2026-10-01_2026-10-";;1;;0;"EUR";;;;;;;;;\r\n' +
        '119,00;"S";;;;;1000;8400;3;0510;"RE-1";;;"RE RE-1 M\u00fcller";;;\r\n',
      'latin1',
    );
    accountingExport.findFirst.mockResolvedValue({
      ...existingRow,
      site_ids: [],
      file_bytes: new Uint8Array(storedBytes),
      file_sha256: 'stored-sha',
      byte_length: storedBytes.length,
    });

    const file = await service.download('run-1');

    expect(file.bytes.equals(storedBytes)).toBe(true);
    expect(file.sha256).toBe('stored-sha');
    expect(file.byteLength).toBe(storedBytes.length);
    expect(mockSerialize).not.toHaveBeenCalled();
  });
});

describe('AccountingExportService.list (characterisation)', () => {
  function run(id: string, siteIds: string[], createdAt: string) {
    return {
      id,
      legal_entity_id: 'le-1',
      date_from: new Date('2025-01-01'),
      date_to: new Date('2025-01-31'),
      file_sha256: `SHA-${id}`,
      document_count: 1,
      row_count: 1,
      byte_length: 10,
      createdAt: new Date(createdAt),
      created_by_user_id: 'user-1',
      site_ids: siteIds,
      profile_snapshot: { profileCode: 'ACP-DATEV-DE-SKR03-1' },
      document_manifest: [],
    };
  }

  const runs = [
    run('run-ok-1', ['s1'], '2025-03-03'),
    run('run-ok-2', ['s1'], '2025-03-02'),
    run('run-ok-3', ['s1'], '2025-03-01'),
    run('run-inactive', ['s-inactive'], '2025-02-01'),
    run('run-uncovered', ['s-uncovered'], '2025-02-02'),
  ];

  const prisma = {
    accountingExport: { findMany: jest.fn<() => Promise<unknown>>() },
    site: { findMany: jest.fn<() => Promise<unknown>>() },
    siteMembership: { findMany: jest.fn<() => Promise<unknown>>() },
    legalEntityAccountingProfile: { findMany: async () => [] },
    tenantMember: { findMany: jest.fn<() => Promise<unknown>>() },
  };

  beforeEach(() => {
    mockLoadCandidates.mockResolvedValue([]);
    prisma.tenantMember.findMany.mockResolvedValue([
      {
        user: {
          id: 'user-1',
          firstName: 'Ada',
          lastName: 'Admin',
          email: 'a@example.com',
        },
      },
    ]);
    prisma.accountingExport.findMany.mockResolvedValue(runs);
    prisma.site.findMany.mockResolvedValue([
      { id: 's1', code: 'S1', name: 'One', is_active: true },
      { id: 's-inactive', code: 'SI', name: 'Off', is_active: false },
      { id: 's-uncovered', code: 'SU', name: 'Other', is_active: true },
    ]);
    prisma.siteMembership.findMany.mockResolvedValue([
      { site_id: 's1' },
      { site_id: 's-inactive' },
    ]);
  });

  const listService = new AccountingExportService(
    prisma as never,
    {
      getTenantId: async () => 'tenant-1',
      getAuthenticatedUser: () => null,
    } as never,
  );
  const list = (query: Record<string, unknown>) => listService.list(query);

  it('AUT-2893: names the creator and the profile and searches the file name', async () => {
    prisma.accountingExport.findMany.mockResolvedValue([
      {
        ...runs[0],
        file_name: 'RZL_Default-Workshop_2025-01_0001.csv',
      },
      runs[1],
    ]);

    const result = await list({ search: 'default-workshop' });

    expect(result.data).toEqual([
      expect.objectContaining({
        id: 'run-ok-1',
        filename: 'RZL_Default-Workshop_2025-01_0001.csv',
        createdByName: 'Ada Admin',
        profileCode: 'ACP-DATEV-DE-SKR03-1',
      }),
    ]);
  });

  it('drops runs with inactive or uncovered sites', async () => {
    const result = await list({});
    expect(result.data.map((row) => row.id)).toEqual([
      'run-ok-1',
      'run-ok-2',
      'run-ok-3',
    ]);
    expect(result.meta).toEqual({ total: 3, page: 1, limit: 25, pageCount: 1 });
    expect(result.data[0].changesSinceRun).toEqual({
      added: [],
      changed: [],
      cancelled: [],
    });
  });

  it('paginates the authorised runs and reports pageCount', async () => {
    const result = await list({ page: 2, limit: 2 });
    expect(result.data.map((row) => row.id)).toEqual(['run-ok-3']);
    expect(result.meta).toEqual({ total: 3, page: 2, limit: 2, pageCount: 2 });
  });

  it('matches search case-insensitively on id, legal entity and sha', async () => {
    const bySha = await list({ search: ' sha-run-ok-2 ' });
    expect(bySha.data.map((row) => row.id)).toEqual(['run-ok-2']);
    const byEntity = await list({ search: 'LE-1' });
    expect(byEntity.meta.total).toBe(3);
    const none = await list({ search: 'nope' });
    expect(none.data).toEqual([]);
    expect(none.meta).toEqual({ total: 0, page: 1, limit: 25, pageCount: 1 });
  });
});

describe('AUT-2226: unwritable booking text blocks preview and generate', () => {
  const blocker = {
    code: 'ACCOUNTING_MAPPING_INCOMPLETE',
    message: 'Booking text of BV-101 cannot be written to the export file.',
    documentId: 'tx-1',
    documentKind: 'STOCK_ADJUSTMENT',
    documentNumber: 'BV-101',
  };

  beforeEach(() => {
    jest.resetAllMocks();
    // A candidate the real loader blocked: no rows, one blocker.
    mockLoadCandidates.mockResolvedValue([
      { id: 'tx-1', kind: 'STOCK_ADJUSTMENT', rows: [], blockers: [blocker] },
    ]);
    mockCollectBlockers.mockReturnValue([blocker]);
    mockFlatten.mockReturnValue([]);
  });

  it('preview reports the blocker and canGenerate false', async () => {
    const { service } = buildService();

    const result = await service.preview(dto);

    expect(result.blockers).toEqual([blocker]);
    expect(result.canGenerate).toBe(false);
  });

  it('AUT-2887: preview names the profile code so export-only roles can mark draft formats', async () => {
    const { service } = buildService();

    const result = await service.preview(dto);

    expect(result.profileCode).toBe('ACP-DATEV-DE-SKR03-1');
  });

  it('generate answers 422 EXPORT_BLOCKED and never serializes', async () => {
    const { service, accountingExport, tx } = buildService();
    accountingExport.findFirst.mockResolvedValue(null);

    const error = await service.generate(dto as never).catch((e) => e);

    expect(error).toBeInstanceOf(UnprocessableEntityException);
    expect((error as UnprocessableEntityException).getResponse()).toMatchObject(
      { code: 'EXPORT_BLOCKED', blockers: [blocker] },
    );
    expect(mockSerialize).not.toHaveBeenCalled();
    expect(tx.accountingExport.create).not.toHaveBeenCalled();
  });
});

describe('AUT-2885: preview names the bills with an assumed export tax rate', () => {
  const bill = (id: string, extra: Record<string, unknown>) => ({
    id,
    kind: 'PURCHASE_INVOICE',
    number: `ER-${id}`,
    date: '2025-01-15',
    grossTotal: '-100.00',
    rows: [],
    blockers: [],
    ...extra,
  });

  beforeEach(() => {
    jest.resetAllMocks();
    mockCollectBlockers.mockReturnValue([]);
    mockFlatten.mockReturnValue([]);
  });

  it('lists assumed bills by number or id, without known rates and left-out bills', async () => {
    mockLoadCandidates.mockResolvedValue([
      bill('1', { exportTaxRateAssumed: true }),
      bill('2', { exportTaxRateAssumed: true, number: null }),
      bill('3', {}),
      bill('4', {
        exportTaxRateAssumed: true,
        blockers: [
          { code: 'PURCHASE_RATED_LINE_NOT_EXPORTABLE', message: 'rated' },
        ],
      }),
    ]);
    const { service } = buildService();

    const result = await service.preview(dto);

    expect(result.assumedTaxRateBillNumbers).toEqual(['ER-1', '2']);
    expect(result.leftOut.documentCount).toBe(1);
  });

  it('AUT-4884: lists each number the file holds differently', async () => {
    mockLoadCandidates.mockResolvedValue([
      bill('1', { number: 'M;1', numberInFile: 'M-1' }),
      bill('2', {}),
    ]);
    const { service } = buildService();

    const result = await service.preview(dto);

    expect(result.rewrittenNumbers).toEqual([
      { number: 'M;1', numberInFile: 'M-1' },
    ]);
  });

  it('AUT-4888: lists the counter bookings that use the accounts of today', async () => {
    mockLoadCandidates.mockResolvedValue([
      bill('1', { onCurrentSettings: true }),
      bill('2', {}),
    ]);
    const { service } = buildService();

    const result = await service.preview(dto);

    expect(result.counterBookingsOnCurrentSettings).toEqual(['ER-1']);
  });
});
