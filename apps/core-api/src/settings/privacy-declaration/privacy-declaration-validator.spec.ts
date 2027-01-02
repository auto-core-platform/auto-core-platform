import { describe, expect, it } from 'vitest';
import {
  assertManifestShape,
  ManifestShapeError,
  type ManifestEntry,
} from './privacy-declaration-manifest.js';
import {
  inspectPrivacyPdf,
  PrivacyPdfError,
} from './privacy-declaration-pdf-inspector.js';
import {
  buildFixturePdf,
  CONTROL_FIXTURE_FIELDS,
  type FixtureField,
} from './privacy-declaration-pdf.spec.support.js';
import { checkPrivacyTemplate } from './privacy-declaration-validator.js';

const consent = (
  field: string,
  overrides: Partial<ManifestEntry> = {},
): ManifestEntry => ({
  pdf_field: field,
  kind: 'CONSENT',
  purpose: 'ORDER_COMMUNICATION',
  channel: 'EMAIL',
  required: false,
  text_snapshot: 'Ich willige ein.',
  ...overrides,
});

async function check(fields: FixtureField[], manifest: ManifestEntry[]) {
  return checkPrivacyTemplate(
    await inspectPrivacyPdf(buildFixturePdf(fields)),
    manifest,
  );
}

describe('privacy declaration PDF check (AUT-2732)', () => {
  const base: FixtureField[] = [...CONTROL_FIXTURE_FIELDS];

  it('reads checkbox state, text fields and hidden flags from the PDF', async () => {
    const fields = await inspectPrivacyPdf(
      buildFixturePdf([
        ...base,
        { name: 'on', type: 'checkbox', checked: true },
        { name: 'off', type: 'checkbox' },
        { name: 'name', type: 'text', value: 'x' },
      ]),
    );
    expect(fields).toEqual(
      expect.arrayContaining([
        { name: 'on', type: 'CHECKBOX', checked: true, hidden: false },
        { name: 'off', type: 'CHECKBOX', checked: false, hidden: false },
        { name: 'name', type: 'TEXT', checked: false, hidden: false },
        { name: 'ACP~RequestId', type: 'TEXT', checked: false, hidden: true },
      ]),
    );
  });

  it('accepts a PDF with unticked consent boxes and three hidden control fields', async () => {
    expect(
      await check([...base, { name: 'c1', type: 'checkbox' }], [consent('c1')]),
    ).toEqual([]);
  });

  it('WHEN a consent checkbox is ticked by default THEN it names the field (anti-criterion)', async () => {
    expect(
      await check(
        [...base, { name: 'c1', type: 'checkbox', checked: true }],
        [consent('c1')],
      ),
    ).toEqual([
      expect.objectContaining({ rule: 'CHECKBOX_PRESELECTED', field: 'c1' }),
    ]);
  });

  it('also refuses a ticked checkbox that the manifest does not list', async () => {
    const issues = await check(
      [...base, { name: 'hidden-consent', type: 'checkbox', checked: true }],
      [],
    );
    expect(issues).toEqual([
      expect.objectContaining({
        rule: 'CHECKBOX_PRESELECTED',
        field: 'hidden-consent',
      }),
    ]);
  });

  it('reports missing fields, wrong types and an empty consent text', async () => {
    const issues = await check(
      [...base, { name: 'txt', type: 'text' }],
      [
        consent('gone'),
        consent('txt', { purpose: 'NEWSLETTER' }),
        consent('txt2', { purpose: 'SERVICE_REMINDER', text_snapshot: ' ' }),
        {
          pdf_field: 'txt',
          kind: 'NOTICE',
          required: false,
          text_snapshot: '',
        },
      ],
    );
    expect(issues.map((i) => `${i.rule}:${i.field}`)).toEqual([
      'PDF_FIELD_MISSING:gone',
      'PDF_FIELD_WRONG_TYPE:txt',
      'PDF_FIELD_MISSING:txt2',
      'CONSENT_TEXT_EMPTY:txt2',
      'PDF_FIELD_WRONG_TYPE:txt',
    ]);
  });

  it('requires the three control fields to exist and be hidden', async () => {
    const issues = await check(
      [
        { name: 'ACP~RequestId', type: 'text' },
        { name: 'ACP~TemplateVersionId', type: 'text', hidden: true },
      ],
      [],
    );
    expect(issues.map((i) => `${i.rule}:${i.field}`)).toEqual([
      'CONTROL_FIELD_NOT_HIDDEN:ACP~RequestId',
      'CONTROL_FIELD_MISSING:ACP~ControllerLegalEntityId',
    ]);
  });

  it('rejects files that are not a readable PDF', async () => {
    await expect(inspectPrivacyPdf(Buffer.from('hello'))).rejects.toEqual(
      expect.objectContaining({ reason: 'NOT_PDF' }),
    );
    await expect(
      inspectPrivacyPdf(Buffer.from('%PDF-1.7\nbroken')),
    ).rejects.toBeInstanceOf(PrivacyPdfError);
    await expect(
      inspectPrivacyPdf(Buffer.alloc(2 * 1024 * 1024 + 1, 'a')),
    ).rejects.toEqual(expect.objectContaining({ reason: 'TOO_LARGE' }));
  });
});

describe('privacy declaration manifest shape', () => {
  it('accepts one consent per purpose and channel', () => {
    expect(() =>
      assertManifestShape([
        consent('a'),
        consent('b', { channel: 'SMS' }),
        { pdf_field: 'n', kind: 'NOTICE', required: false, text_snapshot: '' },
      ]),
    ).not.toThrow();
  });

  it.each([
    ['duplicate field', [consent('a'), consent('a', { channel: 'SMS' })]],
    ['duplicate purpose and channel', [consent('a'), consent('b')]],
    ['consent without channel', [consent('a', { channel: undefined })]],
    ['purpose on a notice', [consent('a', { kind: 'NOTICE' })]],
  ])('rejects %s', (_name, entries) => {
    expect(() => assertManifestShape(entries)).toThrow(ManifestShapeError);
  });
});
