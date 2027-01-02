import { describe, expect, it, vi, type Mock } from 'vitest';
import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  applyCustomerCreateProposal,
  applyCustomerUpdateProposal,
  enrichCustomerCreateProposal,
  enrichCustomerUpdateProposal,
  enrichCustomerUpdateSubmit,
  maskCustomerProposalPayload,
} from './customer-propose.js';
import { normalizePhone } from './customer-phone.util.js';
import {
  customerProposeAddressSchema,
  customerProposeFieldsSchema,
} from './customer-propose.schema.js';
import {
  toCustomerCreateData,
  toCustomerUpdateData,
} from './customer-propose.fields.js';

const TENANT_ID = 'tenant-1';
const CUSTOMER_ID = '00000000-0000-4000-8000-000000000040';

function customerRow(overrides: Record<string, unknown> = {}) {
  return {
    id: CUSTOMER_ID,
    tenant_id: TENANT_ID,
    type: 'PRIVATE',
    first_name: 'Max',
    last_name: 'Mustermann',
    company_name: null,
    email: 'max@example.at',
    phone: '+43 664 123456',
    further_phones: [],
    vat_id: null,
    address_street: 'Mustergasse 1',
    address_zip: '1010',
    address_city: 'Wien',
    address_country: 'AT',
    preferred_language: 'de',
    contact_email_ok: true,
    ...overrides,
  };
}

type Harness = {
  prisma: PrismaService;
  customer: {
    findMany: Mock;
    findFirst: Mock;
    create: Mock;
    update: Mock;
  };
  agentProposal: { findFirst: Mock };
};

function createHarness(rows: Record<string, unknown>[] = []): Harness {
  const customer = {
    findMany: vi
      .fn()
      .mockImplementation(async ({ where }) =>
        rows.filter(
          (row) => !where?.tenant_id || row.tenant_id === where.tenant_id,
        ),
      ),
    findFirst: vi.fn().mockImplementation(async ({ where }) => {
      const found = rows.find(
        (row) =>
          (!where?.tenant_id || row.tenant_id === where.tenant_id) &&
          (!where?.id || row.id === where.id),
      );
      return found ?? null;
    }),
    create: vi.fn().mockImplementation(async ({ data }) => customerRow(data)),
    update: vi
      .fn()
      .mockImplementation(async ({ data }) =>
        customerRow({ ...(rows[0] ?? {}), ...data }),
      ),
  };
  const agentProposal = { findFirst: vi.fn().mockResolvedValue(null) };
  const prisma: PrismaService = {
    site: {
      findFirst: vi
        .fn()
        .mockResolvedValue({ legal_entity: { country_iso: 'AT' } }),
    },
    auditLog: { findMany: vi.fn().mockResolvedValue([]) },
    customer,
    agentProposal,
    $queryRaw: vi.fn().mockResolvedValue([]),
    $transaction: vi.fn((write: (tx: unknown) => unknown) => write(prisma)),
  } as unknown as PrismaService;
  return { prisma, customer, agentProposal };
}

const CREATE_INPUT = {
  customer_type: 'PRIVATE',
  first_name: 'Max',
  last_name: 'Mustermann',
  email: 'max@example.at',
  idempotency_key: 'aut613-create-1',
};

describe('customer proposals (AUT-613)', () => {
  describe('duplicate check', () => {
    it('reports a candidate for the same e-mail', async () => {
      const harness = createHarness([customerRow({ email: 'MAX@example.at' })]);

      const candidates = await findCandidates(harness, CREATE_INPUT);

      expect(candidates).toEqual([
        expect.objectContaining({
          customer_id: CUSTOMER_ID,
          match_reasons: expect.arrayContaining(['email']),
        }),
      ]);
    });

    it('reports a candidate for the same phone in another format', async () => {
      const harness = createHarness([customerRow({ phone: '0664 123456' })]);

      const candidates = await findCandidates(harness, {
        ...CREATE_INPUT,
        email: 'neu@example.at',
        phone: '+43 664 123456',
      });

      expect(candidates[0]?.match_reasons).toContain('phone');
    });

    it('reports a candidate for the same UID', async () => {
      const harness = createHarness([customerRow({ vat_id: 'ATU12345678' })]);

      const candidates = await findCandidates(harness, {
        ...CREATE_INPUT,
        email: 'neu@example.at',
        vat_id: 'at u 12345678',
      });

      expect(candidates[0]?.match_reasons).toContain('vat_id');
    });

    it('reports a candidate for the same name and postcode', async () => {
      const harness = createHarness([
        customerRow({ email: 'other@example.at', first_name: 'Max' }),
      ]);

      const candidates = await findCandidates(harness, {
        ...CREATE_INPUT,
        email: 'neu@example.at',
        address: { zip: '1010' },
      });

      expect(candidates[0]?.match_reasons).toContain('name_zip');
    });

    it('ignores a customer of another tenant', async () => {
      const harness = createHarness([
        customerRow({ tenant_id: 'tenant-2', email: 'max@example.at' }),
      ]);

      const candidates = await findCandidates(harness, CREATE_INPUT);

      expect(candidates).toEqual([]);
      expect(harness.customer.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ tenant_id: TENANT_ID }),
        }),
      );
    });

    it('AUT-4311: allows a create on a shared e-mail and names the holder as a candidate', async () => {
      const harness = createHarness([customerRow({ email: 'max@example.at' })]);

      const proposal = await enrichCustomerCreateProposal(
        { prisma: harness.prisma, tenantId: TENANT_ID },
        CREATE_INPUT,
      );

      expect(proposal).toMatchObject({
        action: 'customer.create',
        duplicate_check: { candidate_ids: [CUSTOMER_ID] },
      });
    });

    it('blocks a create on an exact UID hit', async () => {
      const harness = createHarness([customerRow({ vat_id: 'ATU12345678' })]);

      await expect(
        enrichCustomerCreateProposal(
          { prisma: harness.prisma, tenantId: TENANT_ID },
          { ...CREATE_INPUT, vat_id: 'ATU12345678' },
        ),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
    });

    it('allows a create when only the phone or the name matches', async () => {
      const harness = createHarness([
        customerRow({ email: 'other@example.at', vat_id: null }),
      ]);

      const proposal = await enrichCustomerCreateProposal(
        { prisma: harness.prisma, tenantId: TENANT_ID },
        { ...CREATE_INPUT, email: 'neu@example.at' },
      );

      expect(proposal.action).toBe('customer.create');
    });
  });

  describe('proposal payload', () => {
    it('stores only the submitted fields of a create', async () => {
      const harness = createHarness();

      const proposal = await enrichCustomerCreateProposal(
        { prisma: harness.prisma, tenantId: TENANT_ID },
        CREATE_INPUT,
      );

      expect(Object.keys(proposal.fields).sort()).toEqual([
        'customer_type',
        'email',
        'first_name',
        'last_name',
      ]);
    });

    it('stores only the changed fields of an update', async () => {
      const harness = createHarness([customerRow()]);

      const proposal = await enrichCustomerUpdateProposal(
        { prisma: harness.prisma, tenantId: TENANT_ID },
        {
          customer_id: CUSTOMER_ID,
          changes: {
            email: 'neu@example.at',
            last_name: 'Mustermann',
          },
          reason: 'Neue E-Mail-Adresse',
          idempotency_key: 'aut613-update-1',
        },
      );

      expect(Object.keys(proposal.changes)).toEqual(['email']);
      expect(proposal.customer_id).toBe(CUSTOMER_ID);
    });

    it('refuses an update without any change', async () => {
      const harness = createHarness([customerRow()]);

      await expect(
        enrichCustomerUpdateProposal(
          { prisma: harness.prisma, tenantId: TENANT_ID },
          {
            customer_id: CUSTOMER_ID,
            changes: { email: 'max@example.at' },
            reason: 'Unverändert',
            idempotency_key: 'aut613-update-2',
          },
        ),
      ).rejects.toThrow(/CUSTOMER_NO_CHANGES/);
    });

    it('allows enrich when a pending proposal exists (replay happens on commit)', async () => {
      const harness = createHarness();
      harness.agentProposal.findFirst.mockResolvedValue({ id: 'proposal-1' });

      const proposal = await enrichCustomerCreateProposal(
        { prisma: harness.prisma, tenantId: TENANT_ID },
        CREATE_INPUT,
      );

      expect(proposal.idempotency_key).toBe(CREATE_INPUT.idempotency_key);
    });
  });

  describe('masking', () => {
    it('masks the e-mail, the phone, and the address in the payload', async () => {
      const harness = createHarness();

      const proposal = await enrichCustomerCreateProposal(
        { prisma: harness.prisma, tenantId: TENANT_ID },
        {
          ...CREATE_INPUT,
          phone: '+43 664 123456',
          address: { street: 'Mustergasse 1', zip: '1010' },
        },
      );
      const masked = maskCustomerProposalPayload(proposal) as {
        fields: Record<string, unknown>;
      };

      expect(masked.fields.email).toBe('m***@example.at');
      expect(String(masked.fields.phone)).toContain('456');
      expect(String(masked.fields.phone)).not.toContain('664');
      expect(masked.fields.address).toEqual({ street: '***', zip: '***' });
    });

    it('masks the values of the diff', async () => {
      const harness = createHarness([customerRow()]);

      const outcome = await applyCustomerUpdateProposal(
        { prisma: harness.prisma, tenantId: TENANT_ID },
        await enrichCustomerUpdateProposal(
          { prisma: harness.prisma, tenantId: TENANT_ID },
          {
            customer_id: CUSTOMER_ID,
            changes: { email: 'neu@example.at' },
            reason: 'Neue E-Mail-Adresse',
            idempotency_key: 'aut613-update-1',
          },
        ),
      );

      expect(outcome.diff).toEqual([
        {
          field: 'email',
          before_masked: 'm***@example.at',
          after_masked: 'n***@example.at',
        },
      ]);
    });
  });

  describe('email case (AUT-2370)', () => {
    it('lower-cases the email of a create proposal and of the written data', async () => {
      const harness = createHarness();
      const proposal = await enrichCustomerCreateProposal(
        { prisma: harness.prisma, tenantId: TENANT_ID },
        { ...CREATE_INPUT, email: ' MAX@Example.at ' },
      );
      expect(proposal.fields.email).toBe('max@example.at');
      expect(
        toCustomerCreateData(
          { ...proposal.fields, email: 'MAX@Example.at' },
          TENANT_ID,
          'AT',
        ).email,
      ).toBe('max@example.at');
    });

    it('lower-cases the email of an update proposal', async () => {
      const harness = createHarness([customerRow()]);
      const proposal = await enrichCustomerUpdateProposal(
        { prisma: harness.prisma, tenantId: TENANT_ID },
        {
          customer_id: CUSTOMER_ID,
          changes: { email: 'NEU@Example.at' },
          reason: 'Neue E-Mail-Adresse',
          idempotency_key: 'aut2370-update-1',
        },
      );
      expect(proposal.changes.email).toBe('neu@example.at');
    });

    it('keeps contact_email_ok when only the case of the email differs', () => {
      const data = toCustomerUpdateData(
        customerRow() as never,
        {
          email: 'MAX@Example.at',
        },
        'AT',
      );
      expect(data.email).toBe('max@example.at');
      expect(data).not.toHaveProperty('contact_email_ok');
    });

    it('withdraws contact_email_ok when the address really changes', () => {
      const data = toCustomerUpdateData(
        customerRow() as never,
        {
          email: 'NEU@Example.at',
        },
        'AT',
      );
      expect(data.contact_email_ok).toBe(false);
    });
  });

  describe('apply', () => {
    it('creates the customer of an approved create proposal', async () => {
      const harness = createHarness();

      const outcome = await applyCustomerCreateProposal(
        { prisma: harness.prisma, tenantId: TENANT_ID },
        await enrichCustomerCreateProposal(
          { prisma: harness.prisma, tenantId: TENANT_ID },
          CREATE_INPUT,
        ),
      );

      expect(harness.customer.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            tenant_id: TENANT_ID,
            first_name: 'Max',
            last_name: 'Mustermann',
          }),
        }),
      );
      expect(outcome.entity).toBe('Customer');
      expect(outcome.op).toBe('create');
    });

    it.each(['AT', 'DE'])(
      'creates a customer without a country in the company country %s',
      async (country) => {
        const harness = createHarness();
        (
          harness.prisma.site.findFirst as unknown as Mock
        ).mockResolvedValue({
          legal_entity: { country_iso: country },
        });
        const context = { prisma: harness.prisma, tenantId: TENANT_ID };

        await applyCustomerCreateProposal(
          context,
          await enrichCustomerCreateProposal(context, CREATE_INPUT),
        );

        expect(harness.customer.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({ address_country: country }),
          }),
        );
      },
    );

    it('sets phone_digits when the create proposal includes a phone', async () => {
      const harness = createHarness();
      const phone = '+43 664 1234567';

      await applyCustomerCreateProposal(
        { prisma: harness.prisma, tenantId: TENANT_ID },
        await enrichCustomerCreateProposal(
          { prisma: harness.prisma, tenantId: TENANT_ID },
          { ...CREATE_INPUT, phone },
        ),
      );

      expect(harness.customer.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            phone,
            phone_digits: normalizePhone(phone),
          }),
        }),
      );
    });

    it('AUT-4311: creates although the e-mail was taken in the meantime', async () => {
      const harness = createHarness();
      const proposal = await enrichCustomerCreateProposal(
        { prisma: harness.prisma, tenantId: TENANT_ID },
        CREATE_INPUT,
      );
      harness.customer.findMany.mockResolvedValue([
        customerRow({ email: 'max@example.at' }),
      ]);

      await applyCustomerCreateProposal(
        { prisma: harness.prisma, tenantId: TENANT_ID },
        proposal,
      );
      expect(harness.customer.create).toHaveBeenCalledTimes(1);
    });

    it('withdraws the e-mail confirmation when the address changes', async () => {
      const harness = createHarness([customerRow()]);

      await applyCustomerUpdateProposal(
        { prisma: harness.prisma, tenantId: TENANT_ID },
        await enrichCustomerUpdateProposal(
          { prisma: harness.prisma, tenantId: TENANT_ID },
          {
            customer_id: CUSTOMER_ID,
            changes: { email: 'neu@example.at' },
            reason: 'Neue E-Mail-Adresse',
            idempotency_key: 'aut613-update-1',
          },
        ),
      );

      expect(harness.customer.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ contact_email_ok: false }),
        }),
      );
    });

    it('AUT-4311: applies an e-mail another customer already uses', async () => {
      const harness = createHarness([customerRow()]);
      const proposal = await enrichCustomerUpdateProposal(
        { prisma: harness.prisma, tenantId: TENANT_ID },
        {
          customer_id: CUSTOMER_ID,
          changes: { email: 'taken@example.at' },
          reason: 'Neue E-Mail-Adresse',
          idempotency_key: 'aut613-update-1',
        },
      );
      harness.customer.findMany.mockResolvedValue([
        customerRow({ id: 'other-customer', email: 'taken@example.at' }),
      ]);

      await applyCustomerUpdateProposal(
        { prisma: harness.prisma, tenantId: TENANT_ID },
        proposal,
      );
      expect(harness.customer.update).toHaveBeenCalledTimes(1);
    });

    it('refuses a stale proposal', async () => {
      const harness = createHarness([customerRow()]);
      const proposal = await enrichCustomerUpdateProposal(
        { prisma: harness.prisma, tenantId: TENANT_ID },
        {
          customer_id: CUSTOMER_ID,
          changes: { email: 'neu@example.at' },
          reason: 'Neue E-Mail-Adresse',
          idempotency_key: 'aut613-update-1',
        },
      );
      harness.customer.findFirst.mockResolvedValue(
        customerRow({ email: 'zwischen@example.at' }),
      );

      await expect(
        applyCustomerUpdateProposal(
          { prisma: harness.prisma, tenantId: TENANT_ID },
          proposal,
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(harness.customer.update).not.toHaveBeenCalled();
    });

    it('refuses a customer of another tenant', async () => {
      const harness = createHarness([customerRow({ tenant_id: 'tenant-2' })]);

      await expect(
        applyCustomerUpdateProposal(
          { prisma: harness.prisma, tenantId: TENANT_ID },
          {
            action: 'customer.update',
            idempotency_key: 'aut613-update-1',
            customer_id: CUSTOMER_ID,
            reason: 'Neue E-Mail-Adresse',
            changes: { email: 'neu@example.at' },
            before_digest: 'digest',
            duplicate_check: { digest: 'digest', candidate_ids: [] },
          },
        ),
      ).rejects.toThrow(/not found/i);
    });
  });
});

describe('customer bill-to proposals (AUT-638)', () => {
  const PAYER_ID = '00000000-0000-4000-8000-000000000041';
  const ctx = (harness: Harness) => ({
    prisma: harness.prisma,
    tenantId: TENANT_ID,
  });
  const billToInput = {
    customer_id: CUSTOMER_ID,
    changes: { default_bill_to_customer_id: PAYER_ID },
    reason: 'Leasing company pays',
    idempotency_key: 'aut638-bill-to-1',
  };

  it('stores the bill-to change as a proposal and writes nothing', async () => {
    const harness = createHarness([
      customerRow({ default_bill_to_customer_id: null }),
    ]);

    const proposal = await enrichCustomerUpdateProposal(
      ctx(harness),
      billToInput,
    );

    expect(proposal.changes).toEqual({ default_bill_to_customer_id: PAYER_ID });
    expect(harness.customer.update).not.toHaveBeenCalled();
  });

  it('applies an approved bill-to proposal', async () => {
    const harness = createHarness([
      customerRow({ default_bill_to_customer_id: null }),
      customerRow({
        id: PAYER_ID,
        email: 'payer@example.at',
        default_bill_to_customer_id: null,
      }),
    ]);
    const proposal = await enrichCustomerUpdateProposal(
      ctx(harness),
      billToInput,
    );
    harness.customer.findMany.mockResolvedValue([]);
    Object.assign(harness.customer, { count: vi.fn().mockResolvedValue(0) });

    await applyCustomerUpdateProposal(ctx(harness), proposal);

    expect(harness.customer.update).toHaveBeenCalledWith({
      where: { id: CUSTOMER_ID },
      data: expect.objectContaining({
        default_bill_to_customer_id: PAYER_ID,
      }),
    });
  });

  it('refuses a bill-to that has its own bill-to (chain) when applied', async () => {
    const harness = createHarness([
      customerRow({ default_bill_to_customer_id: null }),
      customerRow({
        id: PAYER_ID,
        default_bill_to_customer_id: '00000000-0000-4000-8000-000000000042',
      }),
    ]);
    const proposal = await enrichCustomerUpdateProposal(
      ctx(harness),
      billToInput,
    );

    await expect(
      applyCustomerUpdateProposal(ctx(harness), proposal),
    ).rejects.toMatchObject({ response: { code: 'CUSTOMER_BILL_TO_CHAIN' } });
    expect(harness.customer.update).not.toHaveBeenCalled();
  });
});

async function findCandidates(
  harness: Harness,
  input: Record<string, unknown>,
) {
  const { findDuplicateCandidates } =
    await import('./customer-duplicate-check.js');
  return findDuplicateCandidates(harness.prisma, TENANT_ID, {
    first_name: (input.first_name as string) ?? null,
    last_name: (input.last_name as string) ?? null,
    company_name: null,
    email: (input.email as string) ?? null,
    phone: (input.phone as string) ?? null,
    vat_id: (input.vat_id as string) ?? null,
    address_zip: (input.address as { zip?: string } | undefined)?.zip ?? null,
  });
}

describe('customer proposal UID and name rules (AUT-1580)', () => {
  const atCustomer = () => customerRow({ vat_id: 'ATU12345678' });

  function update(
    harness: Harness,
    changes: Record<string, unknown>,
    key = 'aut1580-update',
  ) {
    return enrichCustomerUpdateProposal(
      { prisma: harness.prisma, tenantId: TENANT_ID },
      {
        customer_id: CUSTOMER_ID,
        changes,
        reason: 'Stammdaten',
        idempotency_key: key,
      },
    );
  }

  function create(harness: Harness, extra: Record<string, unknown>) {
    return enrichCustomerCreateProposal(
      { prisma: harness.prisma, tenantId: TENANT_ID },
      { ...CREATE_INPUT, email: 'neu@example.at', ...extra },
    );
  }

  it('rejects an update that only sets an invalid UID when the proposal is created', async () => {
    const harness = createHarness([customerRow()]);

    await expect(update(harness, { vat_id: 'XYZ' })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'CUSTOMER_VAT_ID_INVALID' }),
    });
  });

  it('accepts and applies a valid country and UID change together', async () => {
    const harness = createHarness([atCustomer()]);

    const proposal = await update(harness, {
      address: { country: 'DE', zip: '10115' },
      vat_id: 'DE123456789',
    });
    await applyCustomerUpdateProposal(
      { prisma: harness.prisma, tenantId: TENANT_ID },
      proposal,
    );

    expect(harness.customer.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          address_country: 'DE',
          vat_id: 'DE123456789',
        }),
      }),
    );
  });

  it('rejects a country change that leaves the stored UID of another country', async () => {
    const harness = createHarness([atCustomer()]);

    await expect(
      update(harness, { address: { country: 'DE' } }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'CUSTOMER_VAT_ID_INVALID' }),
    });
  });

  it('still checks the merged UID when the customer country changed before execution', async () => {
    const harness = createHarness([customerRow()]);
    const proposal = await update(harness, { vat_id: 'ATU12345678' });
    harness.customer.findFirst.mockResolvedValue(
      customerRow({ address_country: 'DE' }),
    );

    await expect(
      applyCustomerUpdateProposal(
        { prisma: harness.prisma, tenantId: TENANT_ID },
        proposal,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'CUSTOMER_VAT_ID_INVALID' }),
    });
    expect(harness.customer.update).not.toHaveBeenCalled();
  });

  it('rejects a create without country and with an invalid UID (AT default)', async () => {
    const harness = createHarness();

    await expect(create(harness, { vat_id: 'XYZ' })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'CUSTOMER_VAT_ID_INVALID' }),
    });
  });

  it('accepts a create with a valid AT UID and no country', async () => {
    const harness = createHarness();

    const proposal = await create(harness, { vat_id: 'ATU12345678' });

    expect(proposal.fields.vat_id).toBe('ATU12345678');
  });

  it('rejects a company create without company_name', async () => {
    const harness = createHarness();

    await expect(
      create(harness, { customer_type: 'COMPANY' }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'CUSTOMER_NAME_REQUIRED' }),
    });
  });

  it('rejects a private create with only a first name (AUT-2711)', async () => {
    const harness = createHarness();

    await expect(
      create(harness, { last_name: undefined }),
    ).rejects.toMatchObject({ name: 'ZodError' });
    expect(harness.customer.create).not.toHaveBeenCalled();
  });

  it('rejects an update that leaves a private customer with only one name (AUT-2711)', async () => {
    const harness = createHarness([customerRow({ first_name: null })]);

    await expect(update(harness, { last_name: 'Neu' })).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'CUSTOMER_NAME_REQUIRED',
        field: 'first_name',
      }),
    });
  });

  it('creates a proposal without address and warns that an order needs it (AUT-2711)', async () => {
    const harness = createHarness();
    const context = { prisma: harness.prisma, tenantId: TENANT_ID };

    const proposal = await create(harness, { address: undefined });
    const outcome = await applyCustomerCreateProposal(context, proposal);

    expect(proposal.fields.address).toBeUndefined();
    expect(outcome.warnings).toEqual([
      expect.stringContaining('ADDRESS_NEEDED_FOR_ORDER'),
    ]);
  });

  it('gives no address warning for a complete address (AUT-2711)', async () => {
    const harness = createHarness();
    const proposal = await create(harness, {
      address: { street: 'Mustergasse 1', zip: '1010', city: 'Wien' },
    });

    const outcome = await applyCustomerCreateProposal(
      { prisma: harness.prisma, tenantId: TENANT_ID },
      proposal,
    );

    expect(outcome.warnings).toEqual([]);
  });

  it('rejects switching a customer without company name to COMPANY', async () => {
    const harness = createHarness([customerRow()]);

    await expect(
      update(harness, { customer_type: 'COMPANY' }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'CUSTOMER_NAME_REQUIRED' }),
    });
  });

  it('accepts switching to COMPANY together with a company name', async () => {
    const harness = createHarness([customerRow()]);

    const proposal = await update(harness, {
      customer_type: 'COMPANY',
      company_name: 'Muster GmbH',
    });

    expect(proposal.changes.customer_type).toBe('COMPANY');
  });
});

describe('customer proposal plausibility (AUT-2672)', () => {
  it('clears company_name and vat_id when a company turns private', () => {
    const data = toCustomerUpdateData(
      customerRow({
        type: 'COMPANY',
        company_name: 'Pilot GmbH',
        vat_id: 'ATU12345678',
      }) as never,
      { customer_type: 'PRIVATE' },
      'AT',
    );
    expect(data).toMatchObject({
      type: 'PRIVATE',
      company_name: null,
      vat_id: null,
    });
  });

  it('refuses an AT zip of letters and a country change that breaks the stored zip', () => {
    expect(() =>
      toCustomerUpdateData(
        customerRow() as never,
        {
          address: { zip: 'ABCD' },
        },
        'AT',
      ),
    ).toThrow(expect.objectContaining({ response: expect.anything() }));
    expect(() =>
      toCustomerUpdateData(
        customerRow() as never,
        {
          address: { country: 'DE' },
        },
        'AT',
      ),
    ).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          field_issues: expect.arrayContaining([
            expect.objectContaining({ field: 'address_country' }),
          ]),
        }),
      }),
    );
  });

  it.each(['XX', 'ZZ', 'EU', 'Österreich'])(
    'the schema refuses country %s',
    (country) => {
      expect(customerProposeAddressSchema.safeParse({ country }).success).toBe(
        false,
      );
    },
  );

  it('the schema upper-cases a country and refuses a line break', () => {
    expect(customerProposeAddressSchema.parse({ country: 'at' }).country).toBe(
      'AT',
    );
    expect(
      customerProposeFieldsSchema.safeParse({ first_name: 'Max\nMuster' })
        .success,
    ).toBe(false);
  });
});

describe('customer update submit path (AUT-2788)', () => {
  const context = (harness: Harness) => ({
    prisma: harness.prisma,
    tenantId: TENANT_ID,
  });

  it('turns the flat payload into the checked form and refuses a stale approval', async () => {
    const rows = [customerRow({ phone: '+43 664 9876543' })];
    const harness = createHarness(rows);
    const proposal = await enrichCustomerUpdateSubmit(context(harness), {
      customer_id: CUSTOMER_ID,
      phone: '+43 664 1111111',
    });
    expect(proposal.action).toBe('customer.update');
    expect(proposal.changes).toEqual({ phone: '+43 664 1111111' });
    expect(proposal.before_digest).not.toBe('');
    rows[0] = customerRow({ phone: '+43 699 7777777' });
    await expect(
      applyCustomerUpdateProposal(context(harness), proposal),
    ).rejects.toMatchObject({
      response: { code: 'CUSTOMER_STALE_PROPOSAL' },
    });
    expect(harness.customer.update).not.toHaveBeenCalled();
  });

  it('swaps with a further number and keeps the others (AUT-4905)', async () => {
    const work = { phone: '0316 555123', kind: 'WORK', note: 'Büro' };
    const home = { phone: '01 7654321', kind: 'HOME', note: null };
    const harness = createHarness([
      customerRow({ phone_kind: 'MOBILE', further_phones: [work, home] }),
    ]);
    const proposal = await enrichCustomerUpdateSubmit(context(harness), {
      customer_id: CUSTOMER_ID,
      phone: '+43 316 555123',
    });

    await applyCustomerUpdateProposal(context(harness), proposal);

    expect(harness.customer.update.mock.calls[0][0].data).toMatchObject({
      phone: '+43 316 555123',
      phone_digits: '0316555123',
      phone_kind: 'WORK',
      phone_note: 'Büro',
      further_phones: [
        { phone: '+43 664 123456', kind: 'MOBILE', note: null },
        home,
      ],
      further_phone_digits: ' 0664123456 017654321 ',
    });
  });

  it('refuses a blank phone with its own code', async () => {
    const harness = createHarness([customerRow()]);
    await expect(
      enrichCustomerUpdateSubmit(context(harness), {
        customer_id: CUSTOMER_ID,
        phone: '   ',
      }),
    ).rejects.toMatchObject({
      response: { code: 'CUSTOMER_PROPOSAL_VALUE_INVALID' },
    });
  });

  it('AUT-4311: accepts an e-mail another customer already has', async () => {
    const harness = createHarness([
      customerRow(),
      customerRow({
        id: '00000000-0000-4000-8000-000000000041',
        email: 'other@example.at',
      }),
    ]);
    await expect(
      enrichCustomerUpdateSubmit(context(harness), {
        customer_id: CUSTOMER_ID,
        email: 'other@example.at',
      }),
    ).resolves.toMatchObject({ changes: { email: 'other@example.at' } });
  });

  it('does not see a customer of another tenant', async () => {
    const harness = createHarness([customerRow({ tenant_id: 'tenant-2' })]);
    await expect(
      enrichCustomerUpdateSubmit(context(harness), {
        customer_id: CUSTOMER_ID,
        phone: '+43 664 1111111',
      }),
    ).rejects.toMatchObject({ status: 404 });
    expect(harness.customer.findFirst).toHaveBeenCalledWith({
      where: { id: CUSTOMER_ID, tenant_id: TENANT_ID },
    });
  });
});
