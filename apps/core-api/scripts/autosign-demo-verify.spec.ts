import { describe, expect, it, jest } from '@jest/globals';
import {
  readConfig,
  runCli,
  runVerification,
  type VerifyConfig,
} from './autosign-demo-verify.js';
import { buildFixturePdf } from './autosign-demo-verify/fixture-pdf.js';
import { valueToken } from './autosign-demo-verify/report.js';
import { AutosignAdapter } from '../src/integrations/autosign/autosign.adapter.js';
import type {
  OutboundHttpNetwork,
  OutboundHttpRequest,
} from '../src/common/net/outbound-network.js';

const API_KEY = 'sk-demo-key-1234567890';
const USER_ID = 'qa-user-4711';
const SIGNING_URL = 'https://demo.autosign.app/s/SECRET-SIGNING-TOKEN';
const PRIVATE_VALUE = 'private form value 4711 with spaces';

const json = (value: unknown) => Buffer.from(JSON.stringify(value));

/** Fake demo installation: records every request; shapes follow the adapter's contract fixtures. */
function fakeDemo(options: { rejectNonReadonlyFormFields?: boolean } = {}) {
  const requests: OutboundHttpRequest[] = [];
  const known = new Map<string, string>();
  known.set('11111111-1111-4111-8111-111111111111', 'SOMEONE-ELSE');
  const network: OutboundHttpNetwork = {
    resolve: () => Promise.resolve(['93.184.216.34']),
    post: () => Promise.resolve({ status: 200 }),
    request: (req) => {
      requests.push(req);
      const folderId =
        /signature-folders?(?:-info)?\/([^/?]+)/.exec(req.path)?.[1] ?? '';
      if (req.method === 'PUT') {
        const body = JSON.parse(req.body ?? '{}') as {
          referenceId: string;
          documents: { formFields?: { readonly?: boolean }[] }[];
        };
        if (body.documents.length === 0) {
          return Promise.resolve({
            status: 400,
            body: json({ code: 1000, type: 'x', message: 'secret message' }),
          });
        }
        if (folderId !== folderId.toLowerCase()) {
          return Promise.resolve({
            status: 400,
            body: json({ code: 1004, type: 'x', message: 'm' }),
          });
        }
        const formFields = body.documents[0]?.formFields ?? [];
        if (
          options.rejectNonReadonlyFormFields &&
          formFields.some((field) => field.readonly !== true)
        ) {
          return Promise.resolve({
            status: 400,
            body: json({ code: 1003, type: 'x', message: 'm' }),
          });
        }
        known.set(folderId, body.referenceId);
        return Promise.resolve({
          status: 200,
          body: json({ versionId: 'v1', signingExternalUrl: SIGNING_URL }),
        });
      }
      if (req.path.includes('signature-folder-info/')) {
        if (!known.has(folderId)) {
          return Promise.resolve({ status: 404, body: Buffer.alloc(0) });
        }
        return Promise.resolve({
          status: 200,
          body: json({
            id: folderId,
            referenceId: known.get(folderId),
            status: 1,
            version: { id: 'v1', number: 1, time: '2026-12-18T10:00:00Z' },
            versions: [{ id: 'v1', number: 1, time: '2026-12-18T10:00:00Z' }],
            signedDocument: {
              formFields: [
                { key: 'test_consent_a', value: 'false' },
                { key: 'test_consent_b', value: 'true' },
                { key: 'test_hidden_text', value: PRIVATE_VALUE },
              ],
            },
          }),
        });
      }
      if (req.path.includes('signature-folder-infos')) {
        return Promise.resolve({ status: 200, body: json([]) });
      }
      return Promise.resolve({ status: 200, body: Buffer.alloc(0) });
    },
  };
  return { network, requests };
}

const config: VerifyConfig = {
  userId: USER_ID,
  apiKey: API_KEY,
  baseUrl: 'https://demo.autosign.app',
};

describe('readConfig', () => {
  it('aborts with a clear message when the secret is missing', () => {
    const result = readConfig({}, []);
    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.message).toContain('AUTOSIGN_DEMO_API_KEY');
  });

  it('aborts when only one of user id and key is set', () => {
    expect(readConfig({ AUTOSIGN_DEMO_USER_ID: USER_ID }, []).ok).toBe(false);
    expect(readConfig({ AUTOSIGN_DEMO_API_KEY: API_KEY }, []).ok).toBe(false);
  });

  it('refuses a base URL that is not the demo installation', () => {
    const result = readConfig(
      {
        AUTOSIGN_DEMO_USER_ID: USER_ID,
        AUTOSIGN_DEMO_API_KEY: API_KEY,
        AUTOSIGN_DEMO_BASE_URL: 'https://autosign.dealer.example',
      },
      [],
    );
    expect(result.ok).toBe(false);
  });

  it('reads the secret, defaults to the demo and parses the optional arguments', () => {
    const result = readConfig(
      { AUTOSIGN_DEMO_USER_ID: USER_ID, AUTOSIGN_DEMO_API_KEY: API_KEY },
      ['--tablet-client-id', 'client-1', '--signed', 'folder-1'],
    );
    expect(result).toEqual({
      ok: true,
      config: {
        ...config,
        tabletClientId: 'client-1',
        signedFolderId: 'folder-1',
      },
    });
  });
});

describe('runVerification', () => {
  it('sends no network call and exits 2 when the secret is missing', async () => {
    const { network, requests } = fakeDemo();
    const resolve = jest.spyOn(network, 'resolve');
    const stderr: string[] = [];
    const stdout: string[] = [];
    const code = await runCli({
      env: {},
      argv: [],
      network,
      stdout: (t) => stdout.push(t),
      stderr: (t) => stderr.push(t),
    });
    expect(code).toBe(2);
    expect(stderr.join('')).toContain('AUTOSIGN_DEMO_API_KEY');
    expect(stdout).toEqual([]);
    expect(resolve).not.toHaveBeenCalled();
    expect(requests).toEqual([]);
  });

  it('first phase: protocol has no key, user id, signing URL, PDF bytes or field values', async () => {
    const { network, requests } = fakeDemo();
    const report = await runVerification(config, new AutosignAdapter(network));
    expect(requests.length).toBeGreaterThan(0);
    expect(requests.length).toBeLessThanOrEqual(15);
    expect(report).toContain('## folder-id (O19): observed');
    expect(report).toContain('uppercase.autosignCode: 1004');
    expect(report).toContain('put400.carriesErrorDetails: true');
    expect(report).toContain('get404.carriesErrorDetails: false');
    expect(report).toContain('signFolderId:');
    for (const secret of [
      API_KEY,
      USER_ID,
      SIGNING_URL,
      'SECRET-SIGNING-TOKEN',
      'secret message',
      '%PDF',
      'https://',
    ]) {
      expect(report).not.toContain(secret);
    }
    expect(requests.every((req) => req.hostname === 'demo.autosign.app')).toBe(
      true,
    );
    const puts = requests.filter(
      (req) => req.method === 'PUT' && req.path.includes('/signature-folders/'),
    );
    expect(puts.length).toBeGreaterThan(0);
    for (const put of puts) {
      const sent = JSON.parse(put.body ?? '{}') as Record<string, unknown>;
      expect(sent['name']).toBe('ACP QA verification (test data)');
      expect(sent['initiator']).toEqual({
        name: 'ACP QA',
        address: 'Musterstrasse 1, 1010 Wien',
      });
      expect(sent['signatoryParties']).toEqual([
        { id: 'customer', name: 'Pilot Customer' },
      ]);
    }
  });

  it('reports upload as allowed when only non-readonly formFields are refused (1003)', async () => {
    const { network } = fakeDemo({ rejectNonReadonlyFormFields: true });
    const report = await runVerification(config, new AutosignAdapter(network));
    expect(report).toContain('uploadEditableNoFormFields.accepted: true');
    expect(report).toContain('formFieldsNotReadonly.accepted: false');
    expect(report).toContain('formFieldsNotReadonly.autosignCode: 1003');
    expect(report).toContain('uploadAllowed: true');
  });

  it('signed phase leaves a folder it did not create untouched', async () => {
    const { network, requests } = fakeDemo();
    const report = await runVerification(
      { ...config, signedFolderId: '11111111-1111-4111-8111-111111111111' },
      new AutosignAdapter(network),
    );
    expect(report).toContain('## signed-folder (O10, O7, O3): skipped');
    expect(requests.filter((req) => req.method !== 'GET')).toEqual([]);
  });

  it('skips the tablet push without a client id and pushes once with one', async () => {
    const without = fakeDemo();
    expect(
      await runVerification(config, new AutosignAdapter(without.network)),
    ).toContain('## tablet-push (P3): skipped');
    const withClient = fakeDemo();
    const report = await runVerification(
      { ...config, tabletClientId: '7d0e3b8c-6a5e-4e3a-8d6f-2f1b0c9a1111' },
      new AutosignAdapter(withClient.network),
    );
    expect(report).toContain('push: resolved without body');
    expect(
      withClient.requests.filter((req) => req.path.startsWith('/api/clients/')),
    ).toHaveLength(1);
  });

  it('signed phase: reports value tokens, never free-text field values', async () => {
    const { network } = fakeDemo();
    const first = await runVerification(config, new AutosignAdapter(network));
    const folderId = /signFolderId: (\S+)/.exec(first)?.[1] ?? '';
    const report = await runVerification(
      { ...config, signedFolderId: folderId },
      new AutosignAdapter(network),
    );
    expect(report).toContain('returned.test_consent_b: true');
    expect(report).toContain('returned.test_hidden_text: <other>');
    expect(report).toContain('returned.test_readonly_text: <missing>');
    expect(report).toContain('ack2.accepted: true');
    expect(report).not.toContain(PRIVATE_VALUE);
  });
});

describe('fixtures and tokens', () => {
  it('builds a PDF with editable checkboxes only when asked', () => {
    expect(buildFixturePdf().toString('latin1')).toContain('/FT /Btn');
    expect(buildFixturePdf(false).toString('latin1')).not.toContain(
      '/AcroForm /Fields [7',
    );
    expect(buildFixturePdf(false).toString('latin1')).not.toContain('/FT /Btn');
  });

  it('shows only short tokens', () => {
    expect(valueToken('true')).toBe('true');
    expect(valueToken('')).toBe('<empty>');
    expect(valueToken(null)).toBe('<none>');
    expect(valueToken('a value with spaces')).toBe('<other>');
  });
});
