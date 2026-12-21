/**
 * Request and response shapes of autosign API v1, taken from the demo installation's OpenAPI 3.0.1 document
 * (fixtures/autosign-openapi-v1.json). Every schema there has `additionalProperties: false`, so request bodies are
 * built field by field (`toFolderBody`) and never spread from caller objects.
 */
import type {
  AcknowledgementOutcome,
  SignatureFolderInput,
  SignatureFolderStatus,
} from '../../signature/signature-provider.port.js';

export type CreateOrUpdateSignatureFolderRequestBody = Omit<
  SignatureFolderInput,
  'folderId' | 'documents'
> & {
  documents: (Omit<SignatureFolderInput['documents'][number], 'file'> & {
    fileData: string;
  })[];
};

export type AcknowledgementRequestBody = { status: number; message?: string };

export const ACKNOWLEDGEMENT_STATUS: Record<AcknowledgementOutcome, number> = {
  SUCCESS: 0,
  RECOVERABLE_ERROR: 1,
  ERROR: 2,
  IGNORED: 3,
};

export const FOLDER_STATUS: Record<number, SignatureFolderStatus> = {
  0: 'PENDING',
  1: 'SIGNED',
  2: 'EXPIRED',
  3: 'PARTIALLY_SIGNED',
};

export function acknowledgementFromStatus(
  status: number,
): AcknowledgementOutcome | null {
  return (
    (Object.keys(ACKNOWLEDGEMENT_STATUS) as AcknowledgementOutcome[]).find(
      (key) => ACKNOWLEDGEMENT_STATUS[key] === status,
    ) ?? null
  );
}

/** Copies the listed keys that are set; nothing else from the caller's object ever reaches the wire. */
function pick<T extends object, K extends keyof T>(
  source: T,
  keys: readonly K[],
): Pick<T, K> {
  const result: Partial<Pick<T, K>> = {};
  for (const key of keys) {
    if (source[key] !== undefined) {
      result[key] = source[key];
    }
  }
  return result as Pick<T, K>;
}

/** Whitelist per spec schema (`additionalProperties: false`): only documented fields are sent. */
export function toFolderBody(
  folder: SignatureFolderInput,
): CreateOrUpdateSignatureFolderRequestBody {
  return {
    ...pick(folder, ['referenceId', 'name', 'date', 'signingLocation']),
    initiator: pick(folder.initiator, ['name', 'address']),
    signatoryParties: folder.signatoryParties.map((party) => ({
      ...pick(party, ['id', 'name', 'email', 'role']),
      ...(party.signee
        ? { signee: pick(party.signee, ['name', 'email']) }
        : {}),
    })),
    documents: folder.documents.map((document) => ({
      ...pick(document, ['id', 'name']),
      fileData: document.file.toString('base64'),
      ...(document.formFields
        ? {
            formFields: document.formFields.map((field) =>
              pick(field, ['key', 'value', 'readonly']),
            ),
          }
        : {}),
      ...(document.documentType
        ? {
            documentType: pick(document.documentType, [
              'value',
              'displayValue',
            ]),
          }
        : {}),
    })),
    ...(folder.attributes
      ? {
          attributes: folder.attributes.map((attribute) =>
            pick(attribute, ['key', 'displayKey', 'value', 'displayValue']),
          ),
        }
      : {}),
  };
}
