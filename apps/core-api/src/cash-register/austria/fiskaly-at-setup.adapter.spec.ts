import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createFakeFiskalyAt } from './fiskaly-at-fake.test-fixtures.js';
import { FiskalyAtSetupAdapter } from './fiskaly-at-setup.adapter.js';

const seller = {
  legalEntityId: 'entity-1',
  name: 'Beispiel GmbH',
  vatId: 'ATU12345678',
  taxNumber: null,
  street: 'Ringstraße 1',
  zip: '1010',
  city: 'Wien',
};
const credentials = { apiKey: 'fake-key', apiSecret: 'fake-secret' };
const user = {
  participantId: 'TEILNEHM1',
  userId: 'kasse1',
  pin: 'geheim-pin',
};

describe('FiskalyAtSetupAdapter (AUT-4498)', () => {
  const flag = process.env.FISKALY_SIGN_AT_LIVE_ENABLED;
  let fake: ReturnType<typeof createFakeFiskalyAt>;
  let adapter: FiskalyAtSetupAdapter;

  beforeEach(() => {
    process.env.FISKALY_SIGN_AT_LIVE_ENABLED = 'true';
    fake = createFakeFiskalyAt();
    adapter = new FiskalyAtSetupAdapter(fake.fetchImpl, fake.env);
  });

  afterAll(() => {
    if (flag === undefined) delete process.env.FISKALY_SIGN_AT_LIVE_ENABLED;
    else process.env.FISKALY_SIGN_AT_LIVE_ENABLED = flag;
  });

  it('sends nothing while live calls are switched off', async () => {
    delete process.env.FISKALY_SIGN_AT_LIVE_ENABLED;

    await expect(
      adapter.authenticateFinanzOnline(credentials, user),
    ).rejects.toMatchObject({ kind: 'not_configured' });
    expect(fake.calls).toEqual([]);
  });

  it.each([undefined, 'not json', '{"apiKey":"only"}'])(
    'creates no organization with the management credentials %o',
    async (raw) => {
      const unconfigured = new FiskalyAtSetupAdapter(fake.fetchImpl, {
        FISKALY_MANAGEMENT_CREDENTIALS_JSON: raw,
      });

      await expect(
        unconfigured.ensureOrganization(seller),
      ).rejects.toMatchObject({ kind: 'not_configured' });
      expect(fake.calls).toEqual([]);
    },
  );

  it('reuses the organization of a legal entity after a lost answer', async () => {
    fake.state.loseAnswerTo = { method: 'POST', path: /\/organizations$/ };
    await expect(adapter.ensureOrganization(seller)).rejects.toMatchObject({
      kind: 'unavailable',
    });

    const organization = await adapter.ensureOrganization(seller);

    expect(organization.organizationId).toBe('org-1');
    expect(fake.organizations).toHaveLength(1);
  });

  it('finds the organization on a later page of the managing account', async () => {
    fake.organizations.push(
      ...Array.from({ length: 100 }, (_, index) => ({ _id: `other-${index}` })),
      { _id: 'mine', metadata: { acp_legal_entity_id: seller.legalEntityId } },
    );

    const organization = await adapter.ensureOrganization(seller);

    expect(organization.organizationId).toBe('mine');
    expect(fake.organizations).toHaveLength(101);
  });

  it('identifies a company without VAT ID by its tax number', async () => {
    await adapter.ensureSignatureUnit(credentials, 'unit-1', {
      ...seller,
      vatId: null,
      taxNumber: '04-999/9048',
    });

    expect(fake.signatureUnits.get('unit-1')).toMatchObject({
      legal_entity_id: { tax_id: '04-999/9048' },
      state: 'INITIALIZED',
    });
  });

  it('reports a refusal without the request or the provider message', async () => {
    fake.state.rejectFinanzOnline = true;

    const error = await adapter
      .authenticateFinanzOnline(credentials, user)
      .catch((caught: unknown) => caught);

    expect(error).toMatchObject({ kind: 'rejected', status: 400 });
    const printed = `${String(error)}${JSON.stringify(error)}${(error as Error).stack}`;
    for (const secret of [user.pin, user.userId, credentials.apiSecret]) {
      expect(printed).not.toContain(secret);
    }
  });

  it('takes a register that was never created as already out of use', async () => {
    await expect(
      adapter.decommissionRegister(credentials, 'unknown'),
    ).resolves.toBeNull();

    expect(fake.calls.map((call) => call.method)).toEqual(['POST', 'GET']);
  });

  it('reports an ended register and does not set it up again', async () => {
    await adapter.ensureRegister(credentials, 'register-1', 'Werkstatt');

    for (let attempt = 0; attempt < 2; attempt += 1) {
      await expect(
        adapter.decommissionRegister(credentials, 'register-1'),
      ).resolves.toEqual({ serialNumber: 'FAKE-1', env: 'TEST' });
    }
    await expect(
      adapter.ensureRegister(credentials, 'register-1', 'Werkstatt'),
    ).rejects.toMatchObject({ kind: 'rejected' });
  });
});
