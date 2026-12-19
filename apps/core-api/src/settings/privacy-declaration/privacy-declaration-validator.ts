import {
  CONTROL_FIELD_NAMES,
  type ManifestEntry,
} from './privacy-declaration-manifest.js';
import type {
  PdfField,
  PdfFieldType,
} from './privacy-declaration-pdf-inspector.js';

export type PrivacyCheckRule =
  | 'PDF_FIELD_MISSING'
  | 'PDF_FIELD_WRONG_TYPE'
  | 'CHECKBOX_PRESELECTED'
  | 'CONTROL_FIELD_MISSING'
  | 'CONTROL_FIELD_NOT_HIDDEN'
  | 'CONSENT_TEXT_EMPTY';

export type PrivacyCheckIssue = {
  rule: PrivacyCheckRule;
  /** PDF field the issue is about. */
  field: string;
  /** English reason; the UI shows its own text per code. */
  message: string;
};

const EXPECTED_TYPE: Record<ManifestEntry['kind'], PdfFieldType> = {
  NOTICE: 'CHECKBOX',
  CONSENT: 'CHECKBOX',
  CONTROL: 'TEXT',
  PREFILL: 'TEXT',
};

function manifestIssues(
  entry: ManifestEntry,
  byName: ReadonlyMap<string, PdfField>,
): PrivacyCheckIssue[] {
  const field = byName.get(entry.pdf_field);
  const issues: PrivacyCheckIssue[] = [];
  if (!field) {
    issues.push({
      rule: 'PDF_FIELD_MISSING',
      field: entry.pdf_field,
      message: 'The PDF has no field with this name.',
    });
  } else if (field.type !== EXPECTED_TYPE[entry.kind]) {
    issues.push({
      rule: 'PDF_FIELD_WRONG_TYPE',
      field: entry.pdf_field,
      message: `A ${entry.kind} field must be a ${EXPECTED_TYPE[entry.kind].toLowerCase()} in the PDF, found ${field.type.toLowerCase()}.`,
    });
  }
  if (entry.kind === 'CONSENT' && entry.text_snapshot.trim() === '') {
    issues.push({
      rule: 'CONSENT_TEXT_EMPTY',
      field: entry.pdf_field,
      message: 'A consent field needs the exact text the customer sees.',
    });
  }
  return issues;
}

function controlIssues(
  byName: ReadonlyMap<string, PdfField>,
): PrivacyCheckIssue[] {
  return CONTROL_FIELD_NAMES.flatMap((name): PrivacyCheckIssue[] => {
    const field = byName.get(name);
    if (!field) {
      return [
        {
          rule: 'CONTROL_FIELD_MISSING',
          field: name,
          message: 'The PDF needs this control field.',
        },
      ];
    }
    return field.hidden
      ? []
      : [
          {
            rule: 'CONTROL_FIELD_NOT_HIDDEN',
            field: name,
            message: 'The control field must be hidden.',
          },
        ];
  });
}

/**
 * Publish check of a privacy declaration (ADR-0049 §6.2): manifest fields exist with the right type, no checkbox is
 * on by default, the three control fields exist and are hidden, every consent field carries its text.
 */
export function checkPrivacyTemplate(
  fields: readonly PdfField[],
  manifest: readonly ManifestEntry[],
): PrivacyCheckIssue[] {
  const byName = new Map(fields.map((field) => [field.name, field]));
  const preselected = fields
    .filter((field) => field.type === 'CHECKBOX' && field.checked)
    .map((field): PrivacyCheckIssue => ({
      rule: 'CHECKBOX_PRESELECTED',
      field: field.name,
      message: 'A checkbox must not be ticked in the uploaded file.',
    }));
  return [
    ...manifest.flatMap((entry) => manifestIssues(entry, byName)),
    ...preselected,
    ...controlIssues(byName),
  ];
}
