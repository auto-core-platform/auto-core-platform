import {
  acknowledgementFromStatus,
  FOLDER_STATUS,
} from './autosign-contract.js';
import {
  SignatureProviderError,
  type CreatedSignatureFolder,
  type SignatureClient,
  type SignatureFolderObservation,
  type SignatureFolderVersion,
  type SignatureSigningDetail,
} from '../../signature/signature-provider.port.js';

type Json = Record<string, unknown>;

function invalid(): SignatureProviderError {
  return new SignatureProviderError('INVALID_RESPONSE', 'INVALID_BODY', null);
}

export function parseJson(body: Buffer): unknown {
  try {
    return JSON.parse(body.toString('utf8'));
  } catch {
    throw invalid();
  }
}

function asObject(value: unknown): Json {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw invalid();
  }
  return value as Json;
}

function asArray(value: unknown): unknown[] {
  if (value === undefined || value === null) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw invalid();
  }
  return value;
}

function text(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function requiredText(value: unknown): string {
  const result = text(value);
  if (result === null || result === '') {
    throw invalid();
  }
  return result;
}

function version(value: unknown): SignatureFolderVersion | null {
  if (value === undefined || value === null) {
    return null;
  }
  const raw = asObject(value);
  return {
    id: requiredText(raw.id),
    number: typeof raw.number === 'number' ? raw.number : 0,
    time: text(raw.time) ?? '',
  };
}

function signingDetail(value: unknown): SignatureSigningDetail {
  const raw = asObject(value);
  const clientInfo = optionalObject(raw.clientInfo);
  return {
    signatoryPartyId: text(raw.signatoryPartyId),
    clientId: clientInfo === null ? null : text(clientInfo.id),
    clientTime: text(raw.clientTime),
    clientTimeZoneId: text(raw.clientTimeZoneId),
    signee: text(raw.signee),
    signatoryParty: text(raw.signatoryParty),
    signingLocation: text(raw.signingLocation),
    email: text(raw.email),
    emailConfirmation:
      typeof raw.emailConfirmation === 'boolean' ? raw.emailConfirmation : null,
  };
}

export function parseCreated(body: Buffer): CreatedSignatureFolder {
  const raw = asObject(parseJson(body));
  const signingExternalUrl = text(raw.signingExternalUrl);
  return {
    versionId: requiredText(raw.versionId),
    ...(signingExternalUrl ? { signingExternalUrl } : {}),
  };
}

export function parseClients(body: Buffer): SignatureClient[] {
  return asArray(parseJson(body)).map((entry) => {
    const raw = asObject(entry);
    return {
      id: requiredText(raw.id),
      name: text(raw.name) ?? '',
      active: raw.active === true,
      type: raw.type === 1 || raw.type === 'Group' ? 'GROUP' : 'CLIENT',
    };
  });
}

function optionalObject(value: unknown): Json | null {
  return value === undefined || value === null ? null : asObject(value);
}

function formFields(signedDocument: Json | null) {
  return asArray(signedDocument?.formFields).map((field) => {
    const entry = asObject(field);
    return { key: requiredText(entry.key), value: text(entry.value) };
  });
}

function observation(value: unknown): SignatureFolderObservation {
  const raw = asObject(value);
  const status =
    typeof raw.status === 'number' ? FOLDER_STATUS[raw.status] : undefined;
  if (status === undefined) {
    throw invalid();
  }
  const acknowledgement = optionalObject(raw.acknowledgement);
  return {
    folderId: requiredText(raw.id),
    referenceId: text(raw.referenceId),
    status,
    version: version(raw.version),
    versions: asArray(raw.versions).flatMap((entry) => version(entry) ?? []),
    signingDetails: asArray(raw.signingDetails).map(signingDetail),
    formFields: formFields(optionalObject(raw.signedDocument)),
    acknowledgement:
      typeof acknowledgement?.status === 'number'
        ? acknowledgementFromStatus(acknowledgement.status)
        : null,
    actionType: text(raw.actionType),
  };
}

export function parseObservation(body: Buffer): SignatureFolderObservation {
  return observation(parseJson(body));
}

export function parseObservations(body: Buffer): SignatureFolderObservation[] {
  return asArray(parseJson(body)).map(observation);
}
