import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { Logger } from '@nestjs/common';
import Ajv2020Import from 'ajv/dist/2020.js';
import addFormatsImport from 'ajv-formats';
import { AutosignAdapter } from './autosign.adapter.js';
import type {
  OutboundHttpNetwork,
  OutboundHttpRequest,
} from '../../common/net/outbound-network.js';
import { OUTBOUND_TIMEOUT_ERROR } from '../../common/net/outbound-network.js';
import {
  SignatureProviderError,
  type SignatureFolderInput,
  type SignatureProviderConnection,
} from '../../signature/signature-provider.port.js';

type AjvValidate = ((data: unknown) => boolean) & { errors?: unknown };
const Ajv2020 = Ajv2020Import as unknown as new (options?: object) => {
  compile: (schema: object) => AjvValidate;
};
const addFormats = addFormatsImport as unknown as (
  ajv: InstanceType<typeof Ajv2020>,
) => void;

const spec = JSON.parse(
  readFileSync(
    new URL('./fixtures/autosign-openapi-v1.json', import.meta.url),
    'utf8',
  ),
) as { components: object };

/** OpenAPI 3.0 `nullable: true` becomes "this schema or null", which JSON Schema 2020-12 understands. */
function withNullable(node: unknown): unknown {
  if (Array.isArray(node)) {
    return node.map(withNullable);
  }
  if (typeof node !== 'object' || node === null) {
    return node;
  }
  const { nullable, ...rest } = node as Record<string, unknown>;
  const converted = Object.fromEntries(
    Object.entries(rest).map(([key, value]) => [key, withNullable(value)]),
  );
  return nullable === true
    ? { anyOf: [converted, { type: 'null' }] }
    : converted;
}

/** Validates a payload against a component schema of the checked-in OpenAPI document (`additionalProperties: false`). */
function specValidator(schemaName: string): AjvValidate {
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  addFormats(ajv);
  return ajv.compile({
    components: withNullable(spec.components),
    $ref: `#/components/schemas/${schemaName}`,
  });
}

const API_KEY = 'sk-test-api-key-1234567890';
const SIGNING_URL = 'https://sign.example.test/s/SECRET-TOKEN';
const FILE = Buffer.from('%PDF-1.7 confidential-pdf-bytes');
const FORM_VALUE = 'form-value-private-4711';
const FOLDER_ID = '0b9b3d2a-5d51-4d3e-9c1c-6f7f3b1a2c10';
const CLIENT_ID = '7d0e3b8c-6a5e-4e3a-8d6f-2f1b0c9a1111';

const connection: SignatureProviderConnection = {
  baseUrl: 'https://sign.dealer.example',
  userId: 'acp-user',
  apiKey: API_KEY,
};

const folder: SignatureFolderInput = {
  folderId: FOLDER_ID,
  referenceId: 'KV-2026-0012-v2',
  name: 'Kostenvoranschlag KV-2026-0012 (Version 2)',
  date: '2026-12-18',
  initiator: { name: 'Autohaus Beispiel', address: 'Hauptstraße 1, Wien' },
  signatoryParties: [
    {
      id: 'customer',
      name: 'Erika Muster',
      email: 'erika@example.test',
      signee: { name: 'Erika Muster' },
    },
  ],
  documents: [
    {
      id: 'doc-1',
      name: 'KV-2026-0012.pdf',
      file: FILE,
      formFields: [{ key: 'Consent', value: FORM_VALUE, readonly: false }],
      documentType: {
        value: 'ACP_ESTIMATE',
        displayValue: 'Kostenvoranschlag',
      },
    },
  ],
  signingLocation: 'Wien',
  attributes: [{ key: 'acpRequestId', value: FOLDER_ID }],
};

type Reply = { status: number; body?: string | Buffer } | Error;

function fakeNetwork(
  replies: Reply[],
  addresses: string[] = ['93.184.216.34'],
): {
  network: OutboundHttpNetwork;
  requests: OutboundHttpRequest[];
  resolved: string[];
} {
  const requests: OutboundHttpRequest[] = [];
  const resolved: string[] = [];
  const network: OutboundHttpNetwork = {
    resolve: (hostname) => {
      resolved.push(hostname);
      return Promise.resolve(addresses);
    },
    post: () => Promise.reject(new Error('post is not used')),
    request: (req) => {
      requests.push(req);
      const reply = replies.shift();
      if (reply === undefined || reply instanceof Error) {
        return Promise.reject(reply ?? new Error('no reply'));
      }
      return Promise.resolve({
        status: reply.status,
        body: Buffer.from(reply.body ?? ''),
      });
    },
  };
  return { network, requests, resolved };
}

function adapterFor(replies: Reply[], addresses?: string[]) {
  const fake = fakeNetwork(replies, addresses);
  return { adapter: new AutosignAdapter(fake.network), ...fake };
}

async function failureOf(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (error instanceof SignatureProviderError) {
      return error;
    }
    throw error;
  }
  throw new Error('expected a SignatureProviderError');
}

const errorBody = (code: number) =>
  JSON.stringify({ code, type: 'X', message: 'free text with fileData' });

describe('AutosignAdapter', () => {
  describe('contract against the autosign OpenAPI fixture', () => {
    it('sends a createRequest body that the spec accepts and returns versionId and signingExternalUrl', async () => {
      const response = {
        id: FOLDER_ID,
        versionId: 'v-1',
        signingUrlPath: '/s/abc',
        signingExternalUrl: SIGNING_URL,
        registeredClientSigningUrlPath: '/r/abc',
      };
      expect(
        specValidator('CreateOrUpdateSignatureFolderResponse')(response),
      ).toBe(true);
      const { adapter, requests } = adapterFor([
        { status: 200, body: JSON.stringify(response) },
      ]);

      await expect(adapter.createRequest(connection, folder)).resolves.toEqual({
        versionId: 'v-1',
        signingExternalUrl: SIGNING_URL,
      });

      const [req] = requests;
      expect(req.method).toBe('PUT');
      expect(req.path).toBe(`/api/signature-folders/${FOLDER_ID}`);
      const body: unknown = JSON.parse(req.body ?? '');
      const validate = specValidator(
        'CreateOrUpdateSignatureFolderRequestBody',
      );
      expect(validate(body)).toBe(true);
    });

    it('omits signingExternalUrl when autosign has no ExternalBaseUrl', async () => {
      const { adapter } = adapterFor([
        {
          status: 200,
          body: JSON.stringify({ id: FOLDER_ID, versionId: 'v-1' }),
        },
      ]);
      await expect(adapter.createRequest(connection, folder)).resolves.toEqual({
        versionId: 'v-1',
      });
    });

    it('fails the contract check for a request field that is not in the spec', () => {
      const validate = specValidator(
        'CreateOrUpdateSignatureFolderRequestBody',
      );
      const valid = {
        referenceId: 'r',
        name: 'n',
        initiator: { name: 'i' },
        documents: [{ id: 'd', name: 'd.pdf' }],
      };
      expect(validate(valid)).toBe(true);
      expect(validate({ ...valid, customerEmail: 'x@example.test' })).toBe(
        false,
      );
      expect(
        validate({ ...valid, documents: [{ id: 'd', name: 'n', extra: 1 }] }),
      ).toBe(false);
    });

    it('never sends a field outside the spec, even if the caller passes one', async () => {
      const { adapter, requests } = adapterFor([
        {
          status: 200,
          body: JSON.stringify({ id: FOLDER_ID, versionId: 'v' }),
        },
      ]);
      const dirty = {
        ...folder,
        customerPhone: '+43 1 234',
        initiator: { ...folder.initiator, vat: 'ATU1' },
        documents: [{ ...folder.documents[0], note: 'x' }],
      } as unknown as SignatureFolderInput;

      await adapter.createRequest(connection, dirty);

      const body = JSON.parse(requests[0].body ?? '') as Record<
        string,
        unknown
      >;
      expect(body).not.toHaveProperty('customerPhone');
      expect(
        specValidator('CreateOrUpdateSignatureFolderRequestBody')(body),
      ).toBe(true);
    });

    it('parses folder info that the spec accepts', async () => {
      const info = {
        id: FOLDER_ID,
        referenceId: 'KV-1',
        name: 'KV',
        status: 1,
        version: { id: 'v-1', number: 1, time: '2026-12-18T10:00:00Z' },
        versions: [{ id: 'v-1', number: 1, time: '2026-12-18T10:00:00Z' }],
        signingDetails: [
          {
            signatoryPartyId: 'customer',
            clientInfo: { id: CLIENT_ID, name: 'Tablet 1' },
            clientTime: '2026-12-18T10:05:00Z',
            clientTimeZoneId: 'Europe/Vienna',
            signee: 'Erika Muster',
            signatoryParty: 'Erika Muster',
            signingLocation: 'Wien',
            email: 'erika@example.test',
            emailConfirmation: false,
          },
        ],
        signedDocument: { formFields: [{ key: 'Consent', value: 'true' }] },
        acknowledgement: { status: 0 },
        actionType: 'KVA',
      };
      expect(specValidator('SignatureFolderInfo')(info)).toBe(true);
      const { adapter, requests } = adapterFor([
        { status: 200, body: JSON.stringify(info) },
        { status: 200, body: JSON.stringify([info]) },
      ]);

      const one = await adapter.fetchStatus(connection, FOLDER_ID);
      expect(requests[0].path).toBe(`/api/signature-folder-info/${FOLDER_ID}`);
      expect(one).toMatchObject({
        folderId: FOLDER_ID,
        status: 'SIGNED',
        version: { id: 'v-1', number: 1 },
        acknowledgement: 'SUCCESS',
        actionType: 'KVA',
        formFields: [{ key: 'Consent', value: 'true' }],
        signingDetails: [{ clientId: CLIENT_ID, signee: 'Erika Muster' }],
      });

      const pending = await adapter.listPendingAcknowledgement(connection);
      expect(requests[1].path).toBe(
        '/api/signature-folder-infos?acknowledgement-pending=true',
      );
      expect(pending).toHaveLength(1);
    });

    it('lists clients', async () => {
      const clients = [
        { id: CLIENT_ID, name: 'Tablet 1', active: true, type: 0 },
        { id: CLIENT_ID, name: 'Gruppe', active: false, type: 1 },
      ];
      const { adapter } = adapterFor([
        { status: 200, body: JSON.stringify(clients) },
      ]);
      await expect(adapter.listClients(connection)).resolves.toEqual([
        { id: CLIENT_ID, name: 'Tablet 1', active: true, type: 'CLIENT' },
        { id: CLIENT_ID, name: 'Gruppe', active: false, type: 'GROUP' },
      ]);
    });

    it('sends the acknowledgement body defined by the spec', async () => {
      const { adapter, requests } = adapterFor([{ status: 200 }]);
      await adapter.acknowledge(connection, FOLDER_ID, 'IGNORED', 'superseded');
      expect(requests[0].method).toBe('POST');
      expect(requests[0].path).toBe(
        `/api/signature-folders/${FOLDER_ID}/acknowledgements`,
      );
      const body: unknown = JSON.parse(requests[0].body ?? '');
      expect(body).toEqual({ status: 3, message: 'superseded' });
      expect(specValidator('Acknowledgement')(body)).toBe(true);
    });
  });

  describe('requests', () => {
    it('uses Basic auth, JSON accept, HTTPS port 443, the pinned address and the 10 s connect timeout', async () => {
      const { adapter, requests, resolved } = adapterFor([
        { status: 200, body: '[]' },
      ]);
      await adapter.listClients(connection);
      const [req] = requests;
      expect(resolved).toEqual(['sign.dealer.example']);
      expect(req.address).toBe('93.184.216.34');
      expect(req.hostname).toBe('sign.dealer.example');
      expect(req.port).toBe(443);
      expect(req.connectTimeoutMs).toBe(10_000);
      expect(req.headers.authorization).toBe(
        `Basic ${Buffer.from(`acp-user:${API_KEY}`).toString('base64')}`,
      );
      expect(req.headers.accept).toBe('application/json');
    });

    it('answers the tablet push without a body and uses the client path', async () => {
      const { adapter, requests } = adapterFor([{ status: 200 }]);
      await expect(
        adapter.pushToClient(connection, CLIENT_ID, folder),
      ).resolves.toBeUndefined();
      expect(requests[0].path).toBe(
        `/api/clients/${CLIENT_ID}/signature-folders/${FOLDER_ID}`,
      );
    });

    it('downloads the signed document of a pinned version with the long deadline', async () => {
      const { adapter, requests } = adapterFor([
        { status: 200, body: FILE },
        { status: 200, body: FILE },
      ]);
      await expect(
        adapter.downloadSignedDocument(connection, FOLDER_ID, 'v-1'),
      ).resolves.toEqual(FILE);
      await adapter.downloadSignedDocument(connection, FOLDER_ID);
      expect(requests[0].path).toBe(
        `/api/signature-folders/${FOLDER_ID}/version/v-1/signed-document`,
      );
      expect(requests[1].path).toBe(
        `/api/signature-folders/${FOLDER_ID}/signed-document`,
      );
      expect(requests[0].maxResponseBytes).toBeGreaterThan(16 * 1024 * 1024);
    });

    it('sends no request when the base URL is a private IP literal or not HTTPS/443', async () => {
      for (const baseUrl of [
        'https://10.0.0.5',
        'https://127.0.0.1',
        'http://sign.dealer.example',
        'https://sign.dealer.example:1090',
      ]) {
        const { adapter, requests } = adapterFor([{ status: 200, body: '[]' }]);
        const error = await failureOf(
          adapter.listClients({ ...connection, baseUrl }),
        );
        expect(error.type).toBe('TARGET_BLOCKED');
        expect(requests).toHaveLength(0);
      }
    });

    it('sends no request when the host name resolves to a private address (any answer)', async () => {
      for (const addresses of [
        ['10.1.2.3'],
        ['93.184.216.34', '169.254.169.254'],
        [],
      ]) {
        const { adapter, requests } = adapterFor(
          [{ status: 200, body: '[]' }],
          addresses,
        );
        const error = await failureOf(adapter.listClients(connection));
        expect(error.type).toBe('TARGET_BLOCKED');
        expect(requests).toHaveLength(0);
      }
    });
  });

  describe('error mapping', () => {
    it('maps 400 {code: 2000} on the tablet push to CLIENT_UNKNOWN', async () => {
      const { adapter } = adapterFor([{ status: 400, body: errorBody(2000) }]);
      const error = await failureOf(
        adapter.pushToClient(connection, CLIENT_ID, folder),
      );
      expect(error.type).toBe('CLIENT_UNKNOWN');
      expect(error.providerCode).toBe('2000');
    });

    it('maps a 400 without a body to PROVIDER_REJECTED with HTTP_400', async () => {
      const { adapter } = adapterFor([{ status: 400 }]);
      const error = await failureOf(adapter.createRequest(connection, folder));
      expect(error.type).toBe('PROVIDER_REJECTED');
      expect(error.providerCode).toBe('HTTP_400');
      expect(error.httpStatus).toBe(400);
    });

    it('maps an unparsable 404 body on the link PUT to PROVIDER_REJECTED', async () => {
      const { adapter } = adapterFor([
        { status: 404, body: '<html>nope</html>' },
      ]);
      const error = await failureOf(adapter.createRequest(connection, folder));
      expect(error.type).toBe('PROVIDER_REJECTED');
      expect(error.providerCode).toBe('HTTP_404');
    });

    it.each([
      ['pushToClient', 404, 'CLIENT_UNKNOWN'],
      ['fetchStatus', 404, 'NOT_FOUND'],
      ['download', 404, 'NOT_FOUND'],
      ['acknowledge', 404, 'NOT_FOUND'],
    ] as const)(
      'maps a codeless %s %i to %s',
      async (operation, status, type) => {
        const { adapter } = adapterFor([{ status }]);
        const calls = {
          pushToClient: () =>
            adapter.pushToClient(connection, CLIENT_ID, folder),
          fetchStatus: () => adapter.fetchStatus(connection, FOLDER_ID),
          download: () => adapter.downloadSignedDocument(connection, FOLDER_ID),
          acknowledge: () =>
            adapter.acknowledge(connection, FOLDER_ID, 'SUCCESS'),
        };
        expect((await failureOf(calls[operation]())).type).toBe(type);
      },
    );

    it.each([
      [1000, 400, 'PROVIDER_REJECTED'],
      [1001, 400, 'PROVIDER_REJECTED'],
      [1002, 400, 'PROVIDER_REJECTED'],
      [1003, 400, 'PROVIDER_REJECTED'],
      [1004, 400, 'PROVIDER_REJECTED'],
      [1005, 400, 'DOCUMENT_TOO_LARGE'],
      [1006, 400, 'PROVIDER_REJECTED'],
      [2000, 404, 'CLIENT_UNKNOWN'],
      [3000, 400, 'ALREADY_SIGNED'],
      [3001, 400, 'PROVIDER_REJECTED'],
      [3002, 400, 'PROVIDER_REJECTED'],
      [3003, 404, 'PROVIDER_REJECTED'],
      [3004, 400, 'INVALID_ACKNOWLEDGEMENT_STATE'],
      [3005, 400, 'EXTERNAL_LINKS_DISABLED'],
      [3006, 500, 'PROVIDER_EMAIL_FAILED'],
      [3007, 400, 'PROVIDER_EMAIL_FAILED'],
      [3008, 400, 'PROVIDER_EMAIL_FAILED'],
      [3009, 400, 'CONCURRENT_MODIFICATION'],
      [3009, 500, 'CONCURRENT_MODIFICATION'],
      [1999, 400, 'PROVIDER_REJECTED'],
    ] as const)(
      'maps code %i (HTTP %i) to %s regardless of the status',
      async (code, status, type) => {
        const { adapter } = adapterFor([{ status, body: errorBody(code) }]);
        const error = await failureOf(
          adapter.createRequest(connection, folder),
        );
        expect(error.type).toBe(type);
        expect(error.providerCode).toBe(String(code));
      },
    );

    it('maps 401, 403, 5xx, timeout and network errors', async () => {
      const cases: [Reply, string][] = [
        [{ status: 401 }, 'UNAUTHORIZED'],
        [{ status: 403, body: errorBody(403) }, 'UNAUTHORIZED'],
        [{ status: 500, body: errorBody(500) }, 'PROVIDER_UNAVAILABLE'],
        [{ status: 503 }, 'PROVIDER_UNAVAILABLE'],
        [new Error(OUTBOUND_TIMEOUT_ERROR), 'PROVIDER_UNAVAILABLE'],
        [new Error('ECONNRESET'), 'PROVIDER_UNAVAILABLE'],
        [{ status: 302 }, 'PROVIDER_REJECTED'],
      ];
      for (const [reply, type] of cases) {
        const { adapter } = adapterFor([reply]);
        const error = await failureOf(adapter.listClients(connection));
        expect(error.type).toBe(type);
        expect(error.retryable).toBe(type === 'PROVIDER_UNAVAILABLE');
      }
    });

    it('reports a 2xx body that is not the documented shape as INVALID_RESPONSE', async () => {
      const { adapter } = adapterFor([{ status: 200, body: 'not json' }]);
      const error = await failureOf(adapter.fetchStatus(connection, FOLDER_ID));
      expect(error.type).toBe('INVALID_RESPONSE');
    });
  });

  describe('log hygiene', () => {
    it('keeps API key, signing URL, fileData, form values and provider messages out of logs and errors', async () => {
      const sinks = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map(
        (level) =>
          vi
            .spyOn(Logger.prototype, level)
            .mockImplementation(() => undefined),
      );
      const consoles = (['log', 'warn', 'error'] as const).map((level) =>
        vi.spyOn(console, level).mockImplementation(() => undefined),
      );
      const secretMessage = `leak ${SIGNING_URL} ${FORM_VALUE} ${API_KEY} ${FILE.toString('base64')}`;
      const { adapter } = adapterFor([
        {
          status: 400,
          body: JSON.stringify({
            code: 1001,
            type: 'T',
            message: secretMessage,
          }),
        },
        {
          status: 500,
          body: JSON.stringify({ code: 500, message: secretMessage }),
        },
        {
          status: 200,
          body: JSON.stringify({
            id: FOLDER_ID,
            versionId: 'v',
            signingExternalUrl: SIGNING_URL,
          }),
        },
        new Error(`socket closed ${API_KEY}`),
      ]);
      const errors: SignatureProviderError[] = [];
      errors.push(await failureOf(adapter.createRequest(connection, folder)));
      errors.push(await failureOf(adapter.createRequest(connection, folder)));
      await adapter.createRequest(connection, folder);
      errors.push(await failureOf(adapter.createRequest(connection, folder)));

      const logged = JSON.stringify([
        ...sinks.flatMap((spy) => spy.mock.calls),
        ...consoles.flatMap((spy) => spy.mock.calls),
        ...errors.map((error) => ({ ...error, message: error.message })),
      ]);
      for (const secret of [
        API_KEY,
        SIGNING_URL,
        FORM_VALUE,
        FILE.toString('base64'),
        'leak',
        Buffer.from(`acp-user:${API_KEY}`).toString('base64'),
      ]) {
        expect(logged).not.toContain(secret);
      }
      expect(sinks.some((spy) => spy.mock.calls.length > 0)).toBe(true);
      [...sinks, ...consoles].forEach((spy) => spy.mockRestore());
    });
  });
});
