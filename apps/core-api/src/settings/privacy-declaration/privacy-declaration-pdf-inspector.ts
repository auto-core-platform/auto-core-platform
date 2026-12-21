import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

export const MAX_PRIVACY_PDF_BYTES = 2 * 1024 * 1024;
export const MAX_PRIVACY_PDF_PAGES = 20;

const PDF_MAGIC = '%PDF-';
const FLAG_HIDDEN = 2;
const FLAG_NO_VIEW = 32;

export type PdfFieldType =
  'CHECKBOX' | 'RADIO' | 'BUTTON' | 'TEXT' | 'CHOICE' | 'SIGNATURE' | 'OTHER';

/** One form field of the PDF, merged over all its widgets. */
export type PdfField = {
  name: string;
  type: PdfFieldType;
  /** A checkbox or radio button that is on in the file as uploaded. */
  checked: boolean;
  /** Every widget of the field is hidden or not viewable. */
  hidden: boolean;
};

export class PrivacyPdfError extends Error {
  constructor(
    readonly reason:
      'NOT_PDF' | 'TOO_LARGE' | 'UNREADABLE' | 'ENCRYPTED' | 'TOO_MANY_PAGES',
  ) {
    super(reason);
  }
}

type Annotation = {
  subtype?: string;
  fieldName?: string;
  fieldType?: string;
  checkBox?: boolean;
  radioButton?: boolean;
  pushButton?: boolean;
  fieldValue?: unknown;
  annotationFlags?: number;
  hidden?: boolean;
};

function typeOf(annotation: Annotation): PdfFieldType {
  switch (annotation.fieldType) {
    case 'Btn':
      if (annotation.checkBox) {
        return 'CHECKBOX';
      }
      if (annotation.radioButton) {
        return 'RADIO';
      }
      return annotation.pushButton ? 'BUTTON' : 'OTHER';
    case 'Tx':
      return 'TEXT';
    case 'Ch':
      return 'CHOICE';
    case 'Sig':
      return 'SIGNATURE';
    default:
      return 'OTHER';
  }
}

function isChecked(annotation: Annotation): boolean {
  const raw = annotation.fieldValue;
  const value: unknown = Array.isArray(raw) ? (raw as unknown[])[0] : raw;
  return typeof value === 'string' && value !== '' && value !== 'Off';
}

function isHidden(annotation: Annotation): boolean {
  const flags = annotation.annotationFlags ?? 0;
  return (
    annotation.hidden === true ||
    (flags & FLAG_HIDDEN) !== 0 ||
    (flags & FLAG_NO_VIEW) !== 0
  );
}

function widgetField(annotation: Annotation): PdfField | null {
  const name = annotation.fieldName;
  if (annotation.subtype !== 'Widget' || !name) {
    return null;
  }
  const type = typeOf(annotation);
  return {
    name,
    type,
    checked: (type === 'CHECKBOX' || type === 'RADIO') && isChecked(annotation),
    hidden: isHidden(annotation),
  };
}

/** A field with several widgets is on when any widget is on and hidden only when every widget is hidden. */
function mergeInto(fields: Map<string, PdfField>, annotation: Annotation) {
  const widget = widgetField(annotation);
  if (!widget) {
    return;
  }
  const current = fields.get(widget.name);
  fields.set(
    widget.name,
    current
      ? {
          ...current,
          checked: current.checked || widget.checked,
          hidden: current.hidden && widget.hidden,
        }
      : widget,
  );
}

/** Reads the form fields of an uploaded privacy declaration. Throws PrivacyPdfError for files ACP will not store. */
export async function inspectPrivacyPdf(bytes: Buffer): Promise<PdfField[]> {
  if (bytes.length > MAX_PRIVACY_PDF_BYTES) {
    throw new PrivacyPdfError('TOO_LARGE');
  }
  if (bytes.subarray(0, 1024).toString('latin1').indexOf(PDF_MAGIC) === -1) {
    throw new PrivacyPdfError('NOT_PDF');
  }
  const task = getDocument({
    data: Uint8Array.from(bytes),
    disableFontFace: true,
    stopAtErrors: true,
    useSystemFonts: false,
    verbosity: 0,
  });
  try {
    const document = await task.promise;
    if (document.numPages > MAX_PRIVACY_PDF_PAGES) {
      throw new PrivacyPdfError('TOO_MANY_PAGES');
    }
    const fields = new Map<string, PdfField>();
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const annotations = (await page.getAnnotations({
        intent: 'any',
      })) as Annotation[];
      annotations.forEach((annotation) => mergeInto(fields, annotation));
    }
    return [...fields.values()];
  } catch (error) {
    if (error instanceof PrivacyPdfError) {
      throw error;
    }
    const name = error instanceof Error ? error.name : '';
    throw new PrivacyPdfError(
      name === 'PasswordException' ? 'ENCRYPTED' : 'UNREADABLE',
    );
  } finally {
    await task.destroy();
  }
}
