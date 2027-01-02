import { describe, expect, it, vi } from 'vitest';
import { withLegalEntityLabels } from './audit-legal-entity-label.js';

const row = (overrides: Record<string, unknown>) => ({
  entity_type: 'FinanceSettings',
  entity_id: 'tenant-settings',
  entity_label: null as string | null,
  changed_fields: ['lock_date'],
  before: {},
  after: {},
  ...overrides,
});

const createClient = () => {
  const legalEntity = {
    findMany: vi.fn(async () => [
      { id: 'primary', name: 'Erste GmbH' },
      { id: 'second', name: 'Zweite GmbH' },
    ]),
  };
  const legalEntityFinanceSettings = {
    findMany: vi.fn(async () => [
      { id: 'entity-settings', legal_entity_id: 'second' },
    ]),
  };
  return {
    legalEntity,
    legalEntityFinanceSettings,
    client: {
      legalEntity,
      legalEntityFinanceSettings,
    } as unknown as Parameters<typeof withLegalEntityLabels>[0],
  };
};

const labelsOf = async (rows: ReturnType<typeof row>[]) =>
  (await withLegalEntityLabels(createClient().client, 'tenant-1', rows)).map(
    (result) => result.entity_label,
  );

describe('withLegalEntityLabels (AUT-3498)', () => {
  it('names the entity of a lock date: settings row, snapshot, unlock name, else the primary', async () => {
    await expect(
      labelsOf([
        row({ entity_id: 'entity-settings' }),
        row({ after: { legal_entity_id: 'second' } }),
        row({ after: { legal_entity_name: 'Alter Name GmbH' } }),
        row({}),
        row({ changed_fields: ['closing_date'] }),
      ]),
    ).resolves.toEqual([
      'Zweite GmbH',
      'Zweite GmbH',
      'Alter Name GmbH',
      'Erste GmbH',
      'Erste GmbH',
    ]);
  });

  it('names the entity of an accounting profile and never guesses one', async () => {
    const profile = {
      entity_type: 'LegalEntityAccountingProfile',
      changed_fields: ['chart'],
    };
    await expect(
      labelsOf([
        row({ ...profile, before: { legal_entity_id: 'primary' } }),
        row({ ...profile, after: { legal_entity_id: 'unknown' } }),
      ]),
    ).resolves.toEqual(['Erste GmbH', null]);
  });

  it('reads only the tenant and nothing for rows without a legal entity', async () => {
    const { client, legalEntity, legalEntityFinanceSettings } = createClient();
    const rows = [row({ changed_fields: ['price_jump_threshold_percent'] })];

    await expect(
      withLegalEntityLabels(client, 'tenant-1', rows),
    ).resolves.toEqual(rows);
    expect(legalEntity.findMany).not.toHaveBeenCalled();

    await withLegalEntityLabels(client, 'tenant-1', [row({})]);
    expect(legalEntity.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenant_id: 'tenant-1' } }),
    );
    expect(legalEntityFinanceSettings.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenant_id: 'tenant-1' } }),
    );
  });
});
