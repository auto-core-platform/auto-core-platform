import request from 'supertest';
import {
  customerPhones,
  REVEAL_CUSTOMER_PHONES,
} from '../src/customer/customer-phones.js';
import {
  createImportTestClient,
  setupImportE2eSuite,
} from './helpers/import-e2e-suite.js';

const SOURCE = 'synthetic-import';
const HEADERS = [
  'external_id',
  'type',
  'first_name',
  'last_name',
  'phone',
  'phone_mobile',
  'phone_work',
  'salutation',
  'title',
  'title_suffix',
  'letter_salutation',
  'block_level',
  'block_reason',
  'payment_terms_days',
  'payment_terms_text',
  'payment_mode',
  'credit_limit',
  'fax',
];

const TERMS = {
  salutation: 'MS',
  title: 'Dr.',
  title_suffix: 'MSc',
  letter_salutation: 'Liebe Frau Muster',
  block_level: 'ALL',
  block_reason: 'Offene Forderung',
  payment_terms_days: '7',
  payment_terms_text: 'Netto 7 Tage',
  payment_mode: 'ON_ACCOUNT',
  credit_limit: '2000,50',
};
const STORED_TERMS = {
  ...TERMS,
  payment_terms_days: 7,
  credit_limit: '2000.5',
};
const NO_TERMS = {
  salutation: null,
  title: null,
  title_suffix: null,
  letter_salutation: null,
  block_level: 'NONE',
  block_reason: null,
  payment_terms_days: null,
  payment_terms_text: null,
  // A new company starts with "sofort" (AUT-4520).
  payment_mode: 'IMMEDIATE',
  credit_limit: null,
};

function row(
  cells: Record<string, string> = {},
  externalId = 'C-1',
): Record<string, string> {
  return {
    external_id: externalId,
    type: 'PRIVATE',
    first_name: 'Synthetic',
    last_name: externalId,
    ...cells,
  };
}

describe('Customer import salutation, block and payment terms (AUT-4313, e2e)', () => {
  const suite = setupImportE2eSuite('aut4313-terms');
  const customers = createImportTestClient(suite, {
    entityType: 'CUSTOMER',
    sourceSystem: SOURCE,
    headers: HEADERS,
    auditEntityTypes: ['Customer'],
  });

  beforeEach(async () => {
    await suite.prisma.importSource.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        key: SOURCE,
        label: 'Terms import',
      },
    });
  });

  async function stored() {
    const customer = await suite.prisma.customer.findFirstOrThrow({
      where: { tenant_id: suite.tenant.tenantId },
    });
    return {
      ...customer,
      credit_limit: customer.credit_limit?.toString() ?? null,
    };
  }

  async function storedPhones() {
    const customer = await suite.prisma.customer.findFirstOrThrow({
      where: { tenant_id: suite.tenant.tenantId },
      omit: REVEAL_CUSTOMER_PHONES,
    });
    return customerPhones(customer);
  }

  async function importRows(
    rows: Record<string, string>[],
    options: Record<string, boolean> = {},
  ) {
    const job = await customers.dryRun(rows, options);
    await customers.applyJob(job.id);
    return job;
  }

  async function undo(jobId: string) {
    const response = await request(suite.app.getHttpServer())
      .post(`/api/imports/${jobId}/undo`)
      .set('Authorization', `Bearer ${suite.token}`)
      .expect(200);
    expect(response.body.status).toBe('UNDONE');
  }

  it('writes every column on create and audits it', async () => {
    const job = await importRows([row(TERMS)]);

    expect(await stored()).toMatchObject(STORED_TERMS);
    const [audit] = await customers.audits(job.id);
    expect(audit.after).toMatchObject({ block_level: 'ALL' });
  });

  it('reports a block without a reason and an invalid value as error rows', async () => {
    const job = await customers.dryRun([
      row({ block_level: 'INVOICING' }, 'C-1'),
      row({ payment_terms_days: 'vierzehn' }, 'C-2'),
    ]);

    expect(job.totals).toMatchObject({ create: 0, error: 2 });
    const [noReason, badDays] = await customers.rowsOf(job.id);
    expect(noReason.errors).toEqual([
      expect.objectContaining({ field: 'block_reason' }),
    ]);
    expect(badDays.errors).toEqual([
      expect.objectContaining({ field: 'payment_terms_days' }),
    ]);
  });

  it('names a filled column that is not imported in the dry run', async () => {
    const job = await customers.dryRun([row({ fax: '+43 1 000' })]);

    const [planned] = await customers.rowsOf(job.id);
    expect(planned.warnings).toEqual([
      expect.objectContaining({
        code: 'IMPORT_COLUMN_NOT_IMPORTED',
        params: { columns: 'fax' },
      }),
    ]);
  });

  it('updates the columns, audits the change and undo restores the previous values', async () => {
    await importRows([row()]);
    const update = await importRows([row(TERMS)], { update_existing: true });

    expect(await stored()).toMatchObject(STORED_TERMS);
    const [audit] = await customers.audits(update.id);
    expect(audit.diff).toHaveProperty('block_level');

    await undo(update.id);
    expect(await stored()).toMatchObject(NO_TERMS);
  });

  it('imports numbers per kind once, skips a repeat and undo restores the list (AUT-4905)', async () => {
    const mobile = { phone: '+43 664 1234567', kind: 'MOBILE', note: null };
    const work = { phone: '0316 555123', kind: 'WORK', note: null };
    await importRows([
      row({ phone: mobile.phone, phone_mobile: '0664 1234567' }),
    ]);
    expect(await storedPhones()).toEqual([mobile]);

    const both = [row({ phone: mobile.phone, phone_work: work.phone })];
    const update = await importRows(both, { update_existing: true });
    expect(await storedPhones()).toEqual([mobile, work]);

    const repeat = await importRows(both, { update_existing: true });
    expect(repeat.totals).toMatchObject({ update: 0, skip: 1 });
    expect(await storedPhones()).toEqual([mobile, work]);

    await undo(update.id);
    expect(await storedPhones()).toEqual([mobile]);
  });

  it('removes a created customer on undo', async () => {
    const job = await importRows([row(TERMS)]);

    await undo(job.id);

    expect(
      await suite.prisma.customer.count({
        where: { tenant_id: suite.tenant.tenantId },
      }),
    ).toBe(0);
  });

  it.each<Record<string, string>>([{}, { block_level: 'NONE' }])(
    'keeps a stored block when the file says %p',
    async (cells) => {
      await importRows([row(TERMS)]);

      await importRows([row(cells)], { update_existing: true });

      expect(await stored()).toMatchObject(STORED_TERMS);
    },
  );

  it('with fill_empty_only blocks an unblocked customer and keeps filled values', async () => {
    await importRows([row({ title: 'Mag.' })]);

    await importRows([row(TERMS)], {
      update_existing: true,
      fill_empty_only: true,
    });

    // The customer already pays immediately, so that stays.
    expect(await stored()).toMatchObject({
      ...STORED_TERMS,
      title: 'Mag.',
      payment_mode: 'IMMEDIATE',
    });
  });

  it('with fill_empty_only keeps a customer without a payment mode on account and fills the limit', async () => {
    await importRows([row()]);
    await suite.prisma.customer.updateMany({
      where: { tenant_id: suite.tenant.tenantId },
      data: { payment_mode: null },
    });

    await importRows([row({ ...TERMS, payment_mode: 'IMMEDIATE' })], {
      update_existing: true,
      fill_empty_only: true,
    });

    expect(await stored()).toMatchObject({
      payment_mode: null,
      credit_limit: '2000.5',
    });
  });

  it('changes nothing without update_existing and says so', async () => {
    await importRows([row()]);

    const job = await importRows([row(TERMS)]);

    expect(await stored()).toMatchObject(NO_TERMS);
    const [planned] = await customers.rowsOf(job.id);
    expect(planned.action).toBe('SKIP');
    expect(planned.warnings).toEqual([
      expect.objectContaining({ code: 'IMPORT_EXISTING_NOT_UPDATED' }),
    ]);
  });
});
