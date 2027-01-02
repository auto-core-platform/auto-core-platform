import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { BankPayableService } from './bank-payable.service.js';
import { BankReconciliationService } from './bank-reconciliation.service.js';

const MAIN_IBAN = 'AT611904300234573201';
const SECOND_IBAN = 'AT022050302101023600';
const REACHED = new Error('ownership resolved');

function statement(iban: string): Buffer {
  return Buffer.from(
    `<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt><Acct><Id><IBAN>${iban}</IBAN></Id></Acct>
      <Ntry><Amt Ccy="EUR">10.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><BookgDt><Dt>2026-11-10</Dt></BookgDt><AcctSvcrRef>R1</AcctSvcrRef></Ntry>
    </Stmt></BkToCstmrStmt></Document>`,
    'utf8',
  );
}

function build(
  entities: { id: string; iban: string | null }[],
  accounts: { legal_entity_id: string; iban: string }[],
) {
  const prisma = {
    tenantMember: {
      findFirst: vi.fn().mockResolvedValue({ user_id: 'user-1' }),
    },
    siteMembership: {
      findMany: vi
        .fn()
        .mockResolvedValue([
          { site_id: 'site-1', site: { legal_entity_id: 'le-1' } },
        ]),
    },
    site: {
      findMany: vi.fn().mockResolvedValue([{ legal_entity_id: 'le-1' }]),
    },
    legalEntity: { findMany: vi.fn().mockResolvedValue(entities) },
    legalEntityBankAccount: { findMany: vi.fn().mockResolvedValue(accounts) },
    user: { findUnique: vi.fn().mockResolvedValue(null) },
    // Reached only after the account was resolved to exactly one legal entity.
    $transaction: vi.fn().mockRejectedValue(REACHED),
  };
  const tenantContext = {
    getAuthenticatedUser: () => ({ role: 'ADMIN', userId: 'u1' }),
    getTenantId: () => Promise.resolve('tenant-1'),
  };
  const service = new BankReconciliationService(
    prisma as never,
    tenantContext as never,
    {} as never,
    new BankPayableService(),
    {} as never,
  );
  return { service, prisma };
}

const upload = (iban: string) =>
  ({ buffer: statement(iban) }) as Express.Multer.File;

describe('statement account resolution (AUT-2922)', () => {
  const previous = process.env.BANK_RECONCILIATION_IBAN_HMAC_SECRET;
  beforeAll(() => {
    process.env.BANK_RECONCILIATION_IBAN_HMAC_SECRET = 'unit-test-secret';
  });
  afterAll(() => {
    if (previous === undefined) {
      delete process.env.BANK_RECONCILIATION_IBAN_HMAC_SECRET;
    } else {
      process.env.BANK_RECONCILIATION_IBAN_HMAC_SECRET = previous;
    }
  });

  it.each([MAIN_IBAN, SECOND_IBAN])(
    'accepts the statement of %s of one legal entity with two accounts',
    async (iban) => {
      const { service } = build(
        [{ id: 'le-1', iban: MAIN_IBAN }],
        [{ legal_entity_id: 'le-1', iban: SECOND_IBAN }],
      );
      await expect(service.importStatement(upload(iban))).rejects.toBe(REACHED);
    },
  );

  it('reads both account sources with tenant_id', async () => {
    const { service, prisma } = build([], []);
    await service.importStatement(upload(SECOND_IBAN)).catch(() => undefined);
    expect(prisma.legalEntity.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: 'tenant-1' }),
      }),
    );
    expect(prisma.legalEntityBankAccount.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: 'tenant-1' }),
      }),
    );
  });

  it('rejects an IBAN that no account of any legal entity has', async () => {
    const { service } = build(
      [{ id: 'le-1', iban: MAIN_IBAN }],
      [{ legal_entity_id: 'le-1', iban: SECOND_IBAN }],
    );
    await expect(
      service.importStatement(upload('DE89370400440532013000')),
    ).rejects.toMatchObject({
      response: { code: 'BANK_STATEMENT_UNKNOWN_ACCOUNT' },
    });
  });

  it('stays ambiguous when two legal entities claim the IBAN', async () => {
    const { service } = build(
      [{ id: 'le-1', iban: MAIN_IBAN }],
      [{ legal_entity_id: 'le-2', iban: MAIN_IBAN }],
    );
    await expect(
      service.importStatement(upload(MAIN_IBAN)),
    ).rejects.toMatchObject({
      response: { code: 'BANK_STATEMENT_ACCOUNT_AMBIGUOUS' },
    });
  });
});
