/**
 * Builds small fillable PDFs for tests (AUT-2732). Hand-written PDF syntax, no library, no customer data.
 * Every field is a widget on page one; `checked` / `hidden` map to /V,/AS and the annotation flag bits.
 */
export type FixtureField =
  | { name: string; type: 'checkbox'; checked?: boolean; hidden?: boolean }
  | { name: string; type: 'text'; value?: string; hidden?: boolean };

const HIDDEN_FLAG = 2;
const PRINT_FLAG = 4;

function escapeText(value: string): string {
  return value.replace(/[\\()]/g, (char) => `\\${char}`);
}

export function buildFixturePdf(fields: readonly FixtureField[]): Buffer {
  const objects: string[] = [];
  const add = (body: string): number => objects.push(body);
  // Object numbers: 1 catalog, 2 pages, 3 page, 4 on-appearance, 5 off-appearance, 6.. widgets.
  const firstWidget = 6;
  const widgetRefs = fields.map((_, index) => `${firstWidget + index} 0 R`);
  add(
    `<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [${widgetRefs.join(' ')}] /NeedAppearances true >> >>`,
  );
  add('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  add(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << >> /Annots [${widgetRefs.join(' ')}] >>`,
  );
  const appearance =
    '<< /Type /XObject /Subtype /Form /BBox [0 0 12 12] /Length 0 >>\nstream\n\nendstream';
  add(appearance);
  add(appearance);
  fields.forEach((field, index) => {
    const flags = field.hidden ? HIDDEN_FLAG : PRINT_FLAG;
    const rect = `[50 ${780 - index * 20} 62 ${792 - index * 20}]`;
    const base = `/Type /Annot /Subtype /Widget /T (${escapeText(field.name)}) /F ${flags} /Rect ${rect}`;
    if (field.type === 'checkbox') {
      const state = field.checked ? '/Yes' : '/Off';
      add(
        `<< ${base} /FT /Btn /V ${state} /DV /Off /AS ${state} /AP << /N << /Yes 4 0 R /Off 5 0 R >> >> >>`,
      );
    } else {
      add(`<< ${base} /FT /Tx /V (${escapeText(field.value ?? '')}) >>`);
    }
  });

  let output = '%PDF-1.7\n';
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(output, 'latin1'));
    output += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefAt = Buffer.byteLength(output, 'latin1');
  output += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    output += `${String(offset).padStart(10, '0')} 00000 n \n`;
  }
  output += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return Buffer.from(output, 'latin1');
}

/** The three hidden control fields every privacy declaration needs (ADR-0049 §6.1). */
export const CONTROL_FIXTURE_FIELDS: readonly FixtureField[] = [
  { name: 'ACP~RequestId', type: 'text', hidden: true },
  { name: 'ACP~TemplateVersionId', type: 'text', hidden: true },
  { name: 'ACP~ControllerLegalEntityId', type: 'text', hidden: true },
];
