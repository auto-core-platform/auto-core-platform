/**
 * Minimal one-page AcroForm PDF for the demo verification (AUT-2737). Built by hand because the repo has no PDF
 * writer. Fields (all fantasy test data): two editable checkboxes, one read-only text field, one hidden text field.
 */
export const FIXTURE_FIELDS = {
  editableCheckboxA: 'test_consent_a',
  editableCheckboxB: 'test_consent_b',
  readonlyText: 'test_readonly_text',
  hiddenText: 'test_hidden_text',
} as const;

const FIELD_FLAG_READONLY = 1;
const ANNOTATION_FLAG_PRINT = 4;
const ANNOTATION_FLAG_HIDDEN_PRINT = 6; // hidden + print

type Widget = {
  name: string;
  kind: 'checkbox' | 'text';
  rect: string;
  fieldFlags: number;
  annotationFlags: number;
  value?: string;
};

const WIDGETS: Widget[] = [
  {
    name: FIXTURE_FIELDS.editableCheckboxA,
    kind: 'checkbox',
    rect: '50 700 70 720',
    fieldFlags: 0,
    annotationFlags: ANNOTATION_FLAG_PRINT,
  },
  {
    name: FIXTURE_FIELDS.editableCheckboxB,
    kind: 'checkbox',
    rect: '50 660 70 680',
    fieldFlags: 0,
    annotationFlags: ANNOTATION_FLAG_PRINT,
  },
  {
    name: FIXTURE_FIELDS.readonlyText,
    kind: 'text',
    rect: '100 600 300 620',
    fieldFlags: FIELD_FLAG_READONLY,
    annotationFlags: ANNOTATION_FLAG_PRINT,
    value: 'fixed',
  },
  {
    name: FIXTURE_FIELDS.hiddenText,
    kind: 'text',
    rect: '100 560 300 580',
    fieldFlags: 0,
    annotationFlags: ANNOTATION_FLAG_HIDDEN_PRINT,
    value: 'hidden',
  },
];

function widgetObject(widget: Widget): string {
  const base = `<< /Type /Annot /Subtype /Widget /Rect [${widget.rect}] /F ${widget.annotationFlags} /T (${widget.name}) /Ff ${widget.fieldFlags} /P 3 0 R`;
  if (widget.kind === 'checkbox') {
    return `${base} /FT /Btn /V /Off /AS /Off /AP << /N << /Yes 5 0 R /Off 6 0 R >> >> >>`;
  }
  return `${base} /FT /Tx /V (${widget.value ?? ''}) /DA (/Helv 10 Tf 0 g) >>`;
}

/** `withFields: false` yields a plain page without any AcroForm, to test the folder id rule in isolation. */
export function buildFixturePdf(withFields = true): Buffer {
  const widgets = withFields ? WIDGETS : [];
  const widgetIds = widgets.map((_, index) => 7 + index);
  const refs = widgetIds.map((id) => `${id} 0 R`).join(' ');
  const checked = 'q 0 0 20 20 re S 0 0 m 20 20 l S 20 0 m 0 20 l S Q';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [' +
      refs +
      '] /DA (/Helv 0 Tf 0 g) /NeedAppearances true >> >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Annots [${refs}] >>`,
    '<< /Length 0 >>\nstream\n\nendstream',
    `<< /Type /XObject /Subtype /Form /BBox [0 0 20 20] /Length ${checked.length} >>\nstream\n${checked}\nendstream`,
    '<< /Type /XObject /Subtype /Form /BBox [0 0 20 20] /Length 0 >>\nstream\n\nendstream',
    ...widgets.map(widgetObject),
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefAt = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}
