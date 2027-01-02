import { describe, expect, it } from 'vitest';
import { createFakeDsfinvk } from './fiskaly-dsfinvk-fake.test-fixtures.js';
import { FiskalyDsfinvkAdapter } from './fiskaly-dsfinvk.adapter.js';

const ref = { tenantId: 't1', secretRef: 'ref', env: 'TEST' as const };

function setup(env: NodeJS.ProcessEnv = { FISKALY_SIGN_DE_ENABLED: 'true' }) {
  const fake = createFakeDsfinvk();
  const adapter = new FiskalyDsfinvkAdapter(
    () => Promise.resolve({ apiKey: 'fake-key', apiSecret: 'fake-secret' }),
    fake.fetchImpl,
    env,
  );
  return { fake, adapter };
}

describe('FiskalyDsfinvkAdapter', () => {
  it('WHEN the switch is off THEN nothing is sent', async () => {
    const { fake, adapter } = setup({});

    await expect(adapter.putClosing(ref, 'c1', {})).rejects.toMatchObject({
      kind: 'not_configured',
    });
    expect(fake.calls).toEqual([]);
  });

  it('WHEN a LIVE company is not switched on THEN nothing is sent', async () => {
    const { fake, adapter } = setup();

    await expect(
      adapter.putClosing({ ...ref, env: 'LIVE' }, 'c1', {}),
    ).rejects.toMatchObject({ kind: 'not_configured' });
    expect(fake.calls).toEqual([]);
  });

  it('WHEN the provider is not reachable THEN the failure can be repeated', async () => {
    const { fake, adapter } = setup();
    fake.state.down = true;

    await expect(adapter.readClosing(ref, 'c1')).rejects.toMatchObject({
      kind: 'unavailable',
    });
  });

  it('WHEN a closing is refused THEN the reason of the provider is kept', async () => {
    const { fake, adapter } = setup();
    fake.state.refuse = 'vat_definition_export_id is unknown';

    await expect(adapter.putClosing(ref, 'c1', {})).rejects.toMatchObject({
      kind: 'rejected',
      reason: 'vat_definition_export_id is unknown',
    });
  });

  it('WHEN the provider checks a closing THEN its states are read', async () => {
    const { fake, adapter } = setup();
    expect(await adapter.readClosing(ref, 'c1')).toBeNull();

    await adapter.putClosing(ref, 'c1', {});
    expect(await adapter.readClosing(ref, 'c1')).toMatchObject({
      state: 'pending',
    });
    fake.completeClosings();
    expect(await adapter.readClosing(ref, 'c1')).toMatchObject({
      state: 'completed',
    });
    fake.state.closingError = 'sum mismatch';
    await adapter.putClosing(ref, 'c2', {});
    expect(await adapter.readClosing(ref, 'c2')).toEqual({
      state: 'error',
      reason: 'sum mismatch',
    });
  });

  it('WHEN a register is known THEN its master data is not sent again', async () => {
    const { fake, adapter } = setup();

    await adapter.ensureCashRegister(ref, 'client', 'tss');
    await adapter.ensureCashRegister(ref, 'client', 'tss');

    expect(fake.calls.filter((call) => call.startsWith('PUT'))).toHaveLength(1);
    expect(fake.registers.get('client')).toMatchObject({
      cash_register_type: { type: 'MASTER', tss_id: 'tss' },
    });
  });

  it('WHEN an export is completed THEN the file is downloaded', async () => {
    const { fake, adapter } = setup();
    const period = { from: '2027-01-01', to: '2027-01-31' };

    await adapter.requestExport(ref, 'e1', period);
    await adapter.requestExport(ref, 'e1', period);
    expect((await adapter.fetchExport(ref, 'e1'))!.file).toBeNull();
    fake.completeExports();

    const done = await adapter.fetchExport(ref, 'e1');
    expect(done!.file!.toString()).toBe('PK-synthetic-dsfinvk');
    expect(fake.exportJobs.get('e1')).toMatchObject({
      request: {
        business_date_start: '2027-01-01',
        business_date_end: '2027-01-31',
      },
    });
  });
});
