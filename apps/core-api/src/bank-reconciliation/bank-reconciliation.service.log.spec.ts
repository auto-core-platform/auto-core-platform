import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from 'vitest';
import { Logger } from '@nestjs/common';

import { BankPayableService } from './bank-payable.service.js';
import { BankReconciliationService } from './bank-reconciliation.service.js';

const SECRET_NAME = 'Erika Geheimname';
const SECRET_IBAN = 'DE89370400440532013000';
const SECRET_TEXT = 'Rechnung RE-2026-0042 Verwendungszweck privat';

function faultyStatement(entryInner: string) {
  return `<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02">
    <BkToCstmrStmt><Stmt><Acct><Id><IBAN>AT611904300234573201</IBAN></Id></Acct>
      <Ntry>${entryInner}
        <NtryDtls><TxDtls>
          <RltdPties><Dbtr><Nm>${SECRET_NAME}</Nm></Dbtr><DbtrAcct><Id><IBAN>${SECRET_IBAN}</IBAN></Id></DbtrAcct></RltdPties>
          <RmtInf><Ustrd>${SECRET_TEXT}</Ustrd></RmtInf>
        </TxDtls></NtryDtls>
      </Ntry>
    </Stmt></BkToCstmrStmt></Document>`;
}

describe('camt.053 import log (AUT-2546 Security Watch)', () => {
  const previousSecret = process.env.BANK_RECONCILIATION_IBAN_HMAC_SECRET;
  let warn: MockInstance;
  let service: BankReconciliationService;

  beforeEach(() => {
    process.env.BANK_RECONCILIATION_IBAN_HMAC_SECRET = 'unit-test-secret';
    warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const tenantContext = {
      getAuthenticatedUser: () => ({ role: 'ADMIN' }),
      getTenantId: () => Promise.resolve('tenant-1'),
    };
    service = new BankReconciliationService(
      {} as never,
      tenantContext as never,
      {} as never,
      new BankPayableService(),
      {} as never,
    );
  });

  afterEach(() => {
    warn.mockRestore();
    if (previousSecret === undefined) {
      delete process.env.BANK_RECONCILIATION_IBAN_HMAC_SECRET;
    } else {
      process.env.BANK_RECONCILIATION_IBAN_HMAC_SECRET = previousSecret;
    }
  });

  it.each([
    [
      'missing amount',
      '<CdtDbtInd>CRDT</CdtDbtInd><BookgDt><Dt>2026-11-10</Dt></BookgDt><AcctSvcrRef>R1</AcctSvcrRef>',
      'AMOUNT',
    ],
    [
      'missing reference',
      '<Amt Ccy="EUR">77.77</Amt><CdtDbtInd>CRDT</CdtDbtInd><BookgDt><Dt>2026-11-10</Dt></BookgDt>',
      'REFERENCE',
    ],
  ])('logs only entry and field for %s', async (_label, inner, field) => {
    await expect(
      service.importStatement({
        buffer: Buffer.from(faultyStatement(inner), 'utf8'),
      } as Express.Multer.File),
    ).rejects.toMatchObject({
      response: { code: 'BANK_STATEMENT_INVALID_ENTRY', field },
    });

    expect(warn).toHaveBeenCalledTimes(1);
    const logged = String(warn.mock.calls[0][0]);
    expect(logged).toBe(`camt.053 import rejected: entry 1, field ${field}`);
    for (const secret of [
      SECRET_NAME,
      SECRET_IBAN,
      SECRET_TEXT,
      '77.77',
      'R1',
    ]) {
      expect(logged).not.toContain(secret);
    }
  });
});
