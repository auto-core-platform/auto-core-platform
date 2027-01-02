import { describe, expect, it } from 'vitest';
import { buildAccountingExportFilename } from './datev-serializer.js';
import { buildBmdAccountingExportFilename } from './bmd-ntcs-import.serializer.js';
import { buildRzlAccountingExportFilename } from './rzl-fibu-import.serializer.js';
import { sanitizeCompanyForFilename } from './accounting-export-filename.js';
import { exportRunFilename } from './accounting-export-summary.mapper.js';

const base = {
  legalEntityId: '8a1f0c22-1111-4222-8333-444455556666',
  dateFrom: '2026-11-01',
  dateTo: '2026-11-30',
  runId: 'b641af84-0173-43fc-9005-31acadbf2cea',
};

describe('AUT-2596 accounting export file names', () => {
  it('names a new RZL run <Profil>_<Firma>_<JJJJ-MM>_<Nr> and counts per legal entity', () => {
    const first = buildRzlAccountingExportFilename({
      ...base,
      legalEntityName: 'Auto Müller GmbH',
      sequence: 1,
    });
    const second = buildRzlAccountingExportFilename({
      ...base,
      legalEntityName: 'Auto Müller GmbH',
      sequence: 2,
    });

    expect(first).toBe('RZL_Auto-Mueller-GmbH_2026-11_0001.csv');
    expect(second).toBe('RZL_Auto-Mueller-GmbH_2026-11_0002.csv');
  });

  it.each([
    ['DATEV', buildAccountingExportFilename],
    ['BMD', buildBmdAccountingExportFilename],
  ])('uses the same scheme for %s and carries no UUID', (profile, build) => {
    const name = build({
      ...base,
      legalEntityName: 'Söhne & Co.',
      sequence: 3,
    });
    expect(name).toBe(`${profile}_Soehne-Co_2026-11_0003.csv`);
    expect(name).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/);
  });

  it('keeps the legacy name for runs without a stored number', () => {
    expect(buildRzlAccountingExportFilename(base)).toBe(
      `RZL_${base.legalEntityId}_2026-11-01_2026-11-30_${base.runId}.csv`,
    );
    expect(
      exportRunFilename({
        id: base.runId,
        legal_entity_id: base.legalEntityId,
        date_from: new Date('2026-11-01'),
        date_to: new Date('2026-11-30'),
        profile_snapshot: { profileCode: 'ACP-RZL-AT-EUR-1' },
        file_name: null,
      }),
    ).toBe(`RZL_${base.legalEntityId}_2026-11-01_2026-11-30_${base.runId}.csv`);
  });

  it('reads the stored name for new runs', () => {
    expect(
      exportRunFilename({
        id: base.runId,
        legal_entity_id: base.legalEntityId,
        date_from: new Date('2026-11-01'),
        date_to: new Date('2026-11-30'),
        profile_snapshot: { profileCode: 'ACP-RZL-AT-EUR-1' },
        file_name: 'RZL_Firma_2026-11_0001.csv',
      }),
    ).toBe('RZL_Firma_2026-11_0001.csv');
  });

  it.each([
    ['  A/B  Werkstatt  ', 'A-B-Werkstatt'],
    ['Größe ÄÖÜ', 'Groesse-AeOeUe'],
    ['=cmd|"x"', 'cmd-x'],
    ['***', 'Firma'],
  ])('cleans the company name %j', (input, expected) => {
    expect(sanitizeCompanyForFilename(input)).toBe(expected);
  });
});
