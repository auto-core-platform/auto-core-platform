import { randomUUID } from 'node:crypto';
import { buildFixturePdf, FIXTURE_FIELDS } from './fixture-pdf.js';
import { valueToken, type CheckResult } from './report.js';
import { AutosignAdapter } from '../../src/integrations/autosign/autosign.adapter.js';
import {
  SignatureProviderError,
  type SignatureFolderInput,
  type SignatureProviderConnection,
} from '../../src/signature/signature-provider.port.js';

type Facts = CheckResult['facts'];
type Attempt<T> =
  | { ok: true; value: T }
  | { ok: false; type: string; code: string | null; status: number | null };

/** Runs one adapter call and keeps only the error type, code and HTTP status of a failure. */
export async function attempt<T>(call: () => Promise<T>): Promise<Attempt<T>> {
  try {
    return { ok: true, value: await call() };
  } catch (error) {
    if (error instanceof SignatureProviderError) {
      return {
        ok: false,
        type: error.type,
        code: error.providerCode,
        status: error.httpStatus,
      };
    }
    return { ok: false, type: 'UNEXPECTED', code: null, status: null };
  }
}

function outcome(result: Attempt<unknown>): Facts {
  return result.ok
    ? { accepted: true }
    : {
        accepted: false,
        errorType: result.type,
        autosignCode: result.code,
        httpStatus: result.status,
      };
}

/** Test data only: fantasy names and addresses, no real customer. */
export function folderInput(
  folderId: string,
  options: { form: 'none' | 'upload' | 'fields' | 'fields-readonly' },
): SignatureFolderInput {
  const fieldValue = (key: string, value: string, readonly: boolean) => ({
    key,
    value,
    readonly,
  });
  const readonly = options.form === 'fields-readonly';
  return {
    folderId,
    referenceId: ownReferenceId(folderId),
    name: 'ACP QA verification (test data)',
    initiator: { name: 'ACP QA', address: 'Musterstrasse 1, 1010 Wien' },
    signatoryParties: [{ id: 'customer', name: 'Pilot Customer' }],
    documents: [
      {
        id: 'doc-1',
        name: 'test-form.pdf',
        file: buildFixturePdf(options.form !== 'none'),
        ...(options.form === 'fields' || options.form === 'fields-readonly'
          ? {
              formFields: [
                fieldValue(FIXTURE_FIELDS.editableCheckboxA, 'false', readonly),
                fieldValue(FIXTURE_FIELDS.editableCheckboxB, 'true', readonly),
                fieldValue(FIXTURE_FIELDS.readonlyText, 'fixed', true),
                fieldValue(FIXTURE_FIELDS.hiddenText, 'hidden', false),
              ],
            }
          : {}),
      },
    ],
  };
}

export type VerifyContext = {
  adapter: AutosignAdapter;
  connection: SignatureProviderConnection;
  tabletClientId?: string;
};

/** O19: folder id format. Canonical lower-case UUID plus one prefixed and one upper-case variant. */
export async function checkFolderId(
  context: VerifyContext,
): Promise<CheckResult> {
  const uuid = randomUUID();
  const cases = {
    canonical: uuid,
    prefixed: `acp-${randomUUID()}`,
    uppercase: randomUUID().toUpperCase(),
  };
  const facts: Facts = {};
  for (const [name, folderId] of Object.entries(cases)) {
    const result = await attempt(() =>
      context.adapter.createRequest(
        context.connection,
        folderInput(folderId, { form: 'none' }),
      ),
    );
    for (const [key, value] of Object.entries(outcome(result))) {
      facts[`${name}.${key}`] = value;
    }
  }
  return { id: 'folder-id', question: 'O19', state: 'observed', facts };
}

export type FormCheck = {
  result: CheckResult;
  /** Accepted folder for the human to sign: the design path (editable checkboxes, no prefill) when accepted. */
  signFolderId: string | null;
  /** A different accepted folder that stays pending, for the O6/O7 probes. */
  probeFolderId: string | null;
};

/** The id `folderInput` derives for the reference, so the script can recognise folders it created itself. */
export const ownReferenceId = (folderId: string) =>
  `ACP-QA-${folderId.slice(0, 8)}`;

/** O10 / `1003`: editable fields via upload, via `formFields` without `readonly`, and a read-only control. */
export async function checkEditableFields(
  context: VerifyContext,
): Promise<FormCheck> {
  const variants = [
    ['uploadEditableNoFormFields', 'upload'],
    ['formFieldsNotReadonly', 'fields'],
    ['formFieldsReadonly', 'fields-readonly'],
  ] as const;
  const facts: Facts = {};
  const accepted: { form: string; folderId: string }[] = [];
  for (const [name, form] of variants) {
    const folderId = randomUUID();
    const result = await attempt(() =>
      context.adapter.createRequest(
        context.connection,
        folderInput(folderId, { form }),
      ),
    );
    for (const [key, value] of Object.entries(outcome(result))) {
      facts[`${name}.${key}`] = value;
    }
    if (result.ok) {
      accepted.push({ form, folderId });
    }
  }
  // The design sends no formFields entry for optional checkboxes, so the upload variant decides.
  facts['uploadAllowed'] =
    facts['uploadEditableNoFormFields.accepted'] === true;
  const signFolder =
    accepted.find((entry) => entry.form === 'upload') ?? accepted[0];
  const probeFolder = accepted.find((entry) => entry !== signFolder);
  return {
    result: {
      id: 'editable-fields',
      question: 'O10',
      state: 'observed',
      facts,
    },
    signFolderId: signFolder?.folderId ?? null,
    probeFolderId: probeFolder?.folderId ?? null,
  };
}

/** Tablet push: no body expected; the version is read through `signature-folder-info`. */
export async function checkTabletPush(
  context: VerifyContext,
): Promise<CheckResult> {
  if (context.tabletClientId === undefined) {
    return {
      id: 'tablet-push',
      question: 'P3',
      state: 'skipped',
      facts: {
        reason:
          'no --tablet-client-id given (a push opens a form on a real tablet)',
      },
    };
  }
  const clientId = context.tabletClientId;
  const folderId = randomUUID();
  const push = await attempt(() =>
    context.adapter.pushToClient(
      context.connection,
      clientId,
      folderInput(folderId, { form: 'none' }),
    ),
  );
  const facts: Facts = { push: push.ok ? 'resolved without body' : push.type };
  if (push.ok) {
    const info = await attempt(() =>
      context.adapter.fetchStatus(context.connection, folderId),
    );
    facts['versionReadable'] = info.ok && info.value.version !== null;
    facts['status'] = info.ok ? info.value.status : null;
  }
  return { id: 'tablet-push', question: 'P3', state: 'observed', facts };
}

/** O20: do 400 and 404 carry `ErrorDetails`? A numeric code in the error means a parsable body was present. */
export async function checkErrorBodies(
  context: VerifyContext,
): Promise<CheckResult> {
  const notFound = await attempt(() =>
    context.adapter.fetchStatus(context.connection, randomUUID()),
  );
  const invalidFolder = folderInput(randomUUID(), { form: 'none' });
  const badRequest = await attempt(() =>
    context.adapter.createRequest(context.connection, {
      ...invalidFolder,
      documents: [],
    }),
  );
  const carriesDetails = (result: Attempt<unknown>) =>
    !result.ok && result.code !== null && /^\d+$/.test(result.code);
  return {
    id: 'error-bodies',
    question: 'O20',
    state: 'observed',
    facts: {
      'get404.httpStatus': notFound.ok ? null : notFound.status,
      'get404.carriesErrorDetails': carriesDetails(notFound),
      'get404.autosignCode': notFound.ok ? null : notFound.code,
      'put400.httpStatus': badRequest.ok ? null : badRequest.status,
      'put400.carriesErrorDetails': carriesDetails(badRequest),
      'put400.autosignCode': badRequest.ok ? null : badRequest.code,
    },
  };
}

/** O6 and O7 on a folder that is still `Pending`: pending list content and `3004`. */
export async function checkPendingBehaviour(
  context: VerifyContext,
  pendingFolderId: string | null,
): Promise<CheckResult> {
  if (pendingFolderId === null) {
    return {
      id: 'pending-folder',
      question: 'O6, O7',
      state: 'skipped',
      facts: { reason: 'no accepted form folder was created' },
    };
  }
  const list = await attempt(() =>
    context.adapter.listPendingAcknowledgement(context.connection),
  );
  const ack = await attempt(() =>
    context.adapter.acknowledge(context.connection, pendingFolderId, 'SUCCESS'),
  );
  return {
    id: 'pending-folder',
    question: 'O6, O7',
    state: 'observed',
    facts: {
      'list.ok': list.ok,
      'list.size': list.ok ? list.value.length : null,
      'list.containsPendingFolder': list.ok
        ? list.value.some((entry) => entry.folderId === pendingFolderId)
        : null,
      ...Object.fromEntries(
        Object.entries(outcome(ack)).map(([key, value]) => [
          `ackOnPending.${key}`,
          value,
        ]),
      ),
    },
  };
}

/** After a human signed our own folder in the demo: O10 return values, O7 idempotency, O3 PUT on a signed folder. */
export async function checkSignedFolder(
  context: VerifyContext,
  folderId: string,
): Promise<CheckResult> {
  const before = await attempt(() =>
    context.adapter.fetchStatus(context.connection, folderId),
  );
  if (!before.ok) {
    return {
      id: 'signed-folder',
      question: 'O10, O7, O3',
      state: 'failed',
      facts: { fetch: before.type, httpStatus: before.status },
    };
  }
  if (before.value.referenceId !== ownReferenceId(folderId)) {
    return {
      id: 'signed-folder',
      question: 'O10, O7, O3',
      state: 'skipped',
      facts: {
        reason: 'folder was not created by this script; nothing was sent to it',
      },
    };
  }
  const facts: Facts = {
    status: before.value.status,
    versionsBefore: before.value.versions.length,
  };
  const returned = new Map(
    before.value.formFields.map((field) => [field.key, field.value]),
  );
  for (const key of Object.values(FIXTURE_FIELDS)) {
    facts[`returned.${key}`] = returned.has(key)
      ? valueToken(returned.get(key))
      : '<missing>';
  }
  const first = await attempt(() =>
    context.adapter.acknowledge(context.connection, folderId, 'SUCCESS'),
  );
  const second = await attempt(() =>
    context.adapter.acknowledge(context.connection, folderId, 'SUCCESS'),
  );
  facts['ack1.accepted'] = first.ok;
  facts['ack2.accepted'] = second.ok;
  if (!second.ok) {
    facts['ack2.autosignCode'] = second.code;
  }
  const put = await attempt(() =>
    context.adapter.createRequest(
      context.connection,
      folderInput(folderId, { form: 'upload' }),
    ),
  );
  for (const [key, value] of Object.entries(outcome(put))) {
    facts[`putOnSigned.${key}`] = value;
  }
  const after = await attempt(() =>
    context.adapter.fetchStatus(context.connection, folderId),
  );
  if (after.ok) {
    facts['versionsAfter'] = after.value.versions.length;
    facts['statusAfter'] = after.value.status;
  }
  return {
    id: 'signed-folder',
    question: 'O10, O7, O3',
    state: 'observed',
    facts,
  };
}
