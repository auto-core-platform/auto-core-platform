import { describe, expect, it } from 'vitest';
import type { ManifestEntry } from '../settings/privacy-declaration/privacy-declaration-manifest.js';
import {
  buildFormFields,
  readSignedForm,
  type ExpectedControlValues,
} from './privacy-declaration-form.js';

const EXPECTED: ExpectedControlValues = {
  requestId: 'req-1',
  templateVersionId: 'ver-1',
  controllerLegalEntityId: 'le-1',
};

const MANIFEST: ManifestEntry[] = [
  {
    pdf_field: 'ACP~Customer~Name',
    kind: 'PREFILL',
    required: false,
    text_snapshot: '',
  },
  {
    pdf_field: 'ACP~Customer~Email',
    kind: 'PREFILL',
    required: false,
    text_snapshot: '',
  },
  {
    pdf_field: 'c_service',
    kind: 'CONSENT',
    purpose: 'SERVICE_REMINDER',
    channel: 'EMAIL',
    required: false,
    text_snapshot: 'Service per E-Mail',
  },
  {
    pdf_field: 'c_news',
    kind: 'CONSENT',
    purpose: 'NEWSLETTER',
    channel: 'EMAIL',
    required: false,
    text_snapshot: 'Newsletter per E-Mail',
  },
];

const CUSTOMER = {
  type: 'PRIVATE' as const,
  company_name: null,
  first_name: 'Erika',
  last_name: 'Muster',
  email: 'erika@example.com',
  address_street: 'Hauptstraße 1',
  address_zip: '1010',
  address_city: 'Wien',
};

const returned = (
  fields: Record<string, string | null>,
  control: Record<string, string> = {
    'ACP~RequestId': 'req-1',
    'ACP~TemplateVersionId': 'ver-1',
    'ACP~ControllerLegalEntityId': 'le-1',
  },
) =>
  Object.entries({ ...control, ...fields }).map(([key, value]) => ({
    key,
    value,
  }));

describe('privacy declaration form', () => {
  describe('buildFormFields', () => {
    it('sends control fields and requested prefill, all read-only, and never a consent field', () => {
      const fields = buildFormFields(MANIFEST, EXPECTED, CUSTOMER);

      expect(fields).toEqual([
        { key: 'ACP~RequestId', value: 'req-1', readonly: true },
        { key: 'ACP~TemplateVersionId', value: 'ver-1', readonly: true },
        { key: 'ACP~ControllerLegalEntityId', value: 'le-1', readonly: true },
        { key: 'ACP~Customer~Name', value: 'Erika Muster', readonly: true },
        {
          key: 'ACP~Customer~Email',
          value: 'erika@example.com',
          readonly: true,
        },
      ]);
    });

    it('uses the company name for a company and skips prefill without a value', () => {
      const fields = buildFormFields(MANIFEST, EXPECTED, {
        ...CUSTOMER,
        type: 'COMPANY',
        company_name: 'Muster KG',
        email: null,
      });

      expect(fields.map((f) => [f.key, f.value])).toContainEqual([
        'ACP~Customer~Name',
        'Muster KG',
      ]);
      expect(fields.some((f) => f.key === 'ACP~Customer~Email')).toBe(false);
    });
  });

  describe('readSignedForm', () => {
    it('reads ticked boxes as grants and everything else as declines', () => {
      const reading = readSignedForm(
        MANIFEST,
        EXPECTED,
        returned({ c_service: 'true', c_news: null, extra: 'ignored' }),
      );

      expect(reading).toEqual({
        ok: true,
        choices: [
          expect.objectContaining({
            purpose: 'SERVICE_REMINDER',
            selected: true,
            textSnapshot: 'Service per E-Mail',
          }),
          expect.objectContaining({ purpose: 'NEWSLETTER', selected: false }),
        ],
      });
    });

    it.each([
      'ACP~RequestId',
      'ACP~TemplateVersionId',
      'ACP~ControllerLegalEntityId',
    ])('rejects a mismatching %s', (field) => {
      const reading = readSignedForm(
        MANIFEST,
        EXPECTED,
        returned(
          { c_service: 'true', c_news: 'true' },
          {
            'ACP~RequestId': 'req-1',
            'ACP~TemplateVersionId': 'ver-1',
            'ACP~ControllerLegalEntityId': 'le-1',
            [field]: 'other',
          },
        ),
      );

      expect(reading).toEqual({ ok: false, problem: 'CONTROL_MISMATCH' });
    });

    it('rejects a missing control field', () => {
      const reading = readSignedForm(MANIFEST, EXPECTED, [
        { key: 'c_service', value: 'true' },
        { key: 'c_news', value: 'true' },
      ]);

      expect(reading).toEqual({ ok: false, problem: 'CONTROL_MISMATCH' });
    });

    it('rejects a form that lacks a manifest checkbox', () => {
      const reading = readSignedForm(
        MANIFEST,
        EXPECTED,
        returned({ c_service: 'true' }),
      );

      expect(reading).toEqual({ ok: false, problem: 'FIELD_MISSING' });
    });

    it('requires an explicit notice checkbox to be ticked', () => {
      const withNotice: ManifestEntry[] = [
        ...MANIFEST,
        {
          pdf_field: 'ACP~Notice~Received',
          kind: 'NOTICE',
          required: true,
          text_snapshot: '',
        },
      ];
      const fields = { c_service: 'false', c_news: 'false' };

      expect(
        readSignedForm(
          withNotice,
          EXPECTED,
          returned({ ...fields, 'ACP~Notice~Received': 'false' }),
        ),
      ).toEqual({ ok: false, problem: 'NOTICE_NOT_CONFIRMED' });
      expect(
        readSignedForm(
          withNotice,
          EXPECTED,
          returned({ ...fields, 'ACP~Notice~Received': 'true' }),
        ).ok,
      ).toBe(true);
    });
  });
});
