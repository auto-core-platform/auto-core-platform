/**
 * HTTP adapter for the fiskaly DSFinV-K API (contract 1.27), called only from the server
 * (AUT-4495). Same keys and switches as SIGN DE: nothing is sent unless
 * `FISKALY_SIGN_DE_ENABLED=true`, a `LIVE` company also needs `FISKALY_SIGN_DE_LIVE_ENABLED=true`.
 */
import {
  createEnvFiskalyCredentialResolver,
  type FiskalyCredentialResolver,
  type FiskalyCredentials,
} from '../../../common/fiskaly/fiskaly-credentials.js';
import {
  fiskalyHttp,
  fiskalyHttpFile,
  type FiskalyFetch,
  type FiskalyHttpResponse,
} from '../../../common/fiskaly/fiskaly-http.js';
import { FiskalyTokenClient } from '../../../common/fiskaly/fiskaly-token.client.js';
import type { TseEnv } from '../german-tse.types.js';
import {
  DsfinvkError,
  type DsfinvkClosingStatus,
  type DsfinvkExportStatus,
  type DsfinvkRef,
  type GermanDsfinvkProvider,
} from './dsfinvk.types.js';

export const FISKALY_DSFINVK_BASE_URL = 'https://dsfinvk.fiskaly.com/api/v1';
export const DSFINVK_TIMEOUT_MS = 30_000;
const REASON_LIMIT = 500;

type Body = Record<string, unknown>;

/** Everything the provider may answer besides these is still being worked on. */
const FAILED_STATES = ['ERROR', 'CANCELLED', 'EXPIRED', 'DELETED'];

function status(body: Body | null): DsfinvkClosingStatus {
  const state = body?.state;
  if (typeof state !== 'string') throw new DsfinvkError('unavailable');
  if (state === 'COMPLETED') return { state: 'completed', reason: null };
  if (!FAILED_STATES.includes(state)) {
    return { state: 'pending', reason: null };
  }
  const error = body?.error as { message?: unknown } | null | undefined;
  return {
    state: 'error',
    reason:
      typeof error?.message === 'string' && error.message
        ? error.message.slice(0, REASON_LIMIT)
        : state,
  };
}

function ok(response: FiskalyHttpResponse): Body | null {
  if (response.status >= 200 && response.status < 300) return response.body;
  const refused =
    response.status >= 400 &&
    response.status < 500 &&
    ![401, 408, 429].includes(response.status);
  const message = response.body?.message;
  throw new DsfinvkError(
    refused ? 'rejected' : 'unavailable',
    refused && typeof message === 'string'
      ? message.slice(0, REASON_LIMIT)
      : null,
  );
}

export class FiskalyDsfinvkAdapter implements GermanDsfinvkProvider {
  private readonly tokens: Record<TseEnv, FiskalyTokenClient>;

  constructor(
    private readonly resolveCredentials: FiskalyCredentialResolver = createEnvFiskalyCredentialResolver(),
    private readonly fetchImpl: FiskalyFetch = fetch,
    private readonly env: NodeJS.ProcessEnv = process.env,
  ) {
    const client = (expected: TseEnv) =>
      new FiskalyTokenClient(
        `${FISKALY_DSFINVK_BASE_URL}/auth`,
        fetchImpl,
        DSFINVK_TIMEOUT_MS,
        (body) => {
          const claims = body.access_token_claims as Body | undefined;
          if (claims?.env !== undefined && claims.env !== expected) {
            throw new DsfinvkError('not_configured');
          }
        },
      );
    this.tokens = { TEST: client('TEST'), LIVE: client('LIVE') };
  }

  async ensureCashRegister(ref: DsfinvkRef, clientId: string, tssId: string) {
    const path = `/cash_registers/${encodeURIComponent(clientId)}`;
    const known = await this.send(ref, 'GET', path);
    if (known.status !== 404) {
      ok(known);
      return;
    }
    ok(
      await this.send(ref, 'PUT', path, {
        cash_register_type: { type: 'MASTER', tss_id: tssId },
        brand: 'ACP',
        model: 'ACP Kasse',
        software: { brand: 'ACP', version: '1' },
        base_currency_code: 'EUR',
      }),
    );
  }

  async putClosing(ref: DsfinvkRef, closingId: string, body: object) {
    ok(
      await this.send(
        ref,
        'PUT',
        `/cash_point_closings/${encodeURIComponent(closingId)}`,
        body,
      ),
    );
  }

  async readClosing(ref: DsfinvkRef, closingId: string) {
    const response = await this.send(
      ref,
      'GET',
      `/cash_point_closings/${encodeURIComponent(closingId)}`,
    );
    return response.status === 404 ? null : status(ok(response));
  }

  async requestExport(
    ref: DsfinvkRef,
    exportId: string,
    period: { from: string; to: string },
  ) {
    const path = `/exports/${encodeURIComponent(exportId)}`;
    const known = await this.send(ref, 'GET', path);
    if (known.status !== 404) {
      ok(known);
      return;
    }
    ok(
      await this.send(ref, 'PUT', path, {
        business_date_start: period.from,
        business_date_end: period.to,
      }),
    );
  }

  async fetchExport(
    ref: DsfinvkRef,
    exportId: string,
  ): Promise<DsfinvkExportStatus | null> {
    const path = `/exports/${encodeURIComponent(exportId)}`;
    const response = await this.send(ref, 'GET', path);
    if (response.status === 404) return null;
    const answer = status(ok(response));
    if (answer.state !== 'completed') return { ...answer, file: null };
    return { ...answer, file: await this.download(ref, `${path}/download`) };
  }

  private async download(ref: DsfinvkRef, path: string): Promise<Buffer> {
    let file: Buffer | undefined;
    ok(
      await this.withToken(ref, async (accessToken) => {
        const answer = await fiskalyHttpFile(
          this.fetchImpl,
          `${FISKALY_DSFINVK_BASE_URL}${path}`,
          accessToken,
          DSFINVK_TIMEOUT_MS,
        );
        file = answer.file;
        return answer;
      }),
    );
    if (!file) throw new DsfinvkError('unavailable');
    return file;
  }

  private send(
    ref: DsfinvkRef,
    method: 'GET' | 'PUT',
    path: string,
    body?: object,
  ) {
    return this.withToken(ref, (accessToken) =>
      fiskalyHttp(
        this.fetchImpl,
        `${FISKALY_DSFINVK_BASE_URL}${path}`,
        { method, accessToken, body },
        DSFINVK_TIMEOUT_MS,
      ),
    );
  }

  private async withToken(
    ref: DsfinvkRef,
    request: (accessToken: string) => Promise<FiskalyHttpResponse>,
  ): Promise<FiskalyHttpResponse> {
    const credentials = await this.credentials(ref);
    try {
      return await this.tokens[ref.env].send(credentials, request);
    } catch (error) {
      if (error instanceof DsfinvkError) throw error;
      // Transport or authentication failure; the cause is dropped on purpose.
      throw new DsfinvkError('unavailable');
    }
  }

  private async credentials(ref: DsfinvkRef): Promise<FiskalyCredentials> {
    const switchedOn =
      this.env.FISKALY_SIGN_DE_ENABLED === 'true' &&
      (ref.env === 'TEST' || this.env.FISKALY_SIGN_DE_LIVE_ENABLED === 'true');
    const credentials = switchedOn ? await this.resolveCredentials(ref) : null;
    if (!credentials) throw new DsfinvkError('not_configured');
    return credentials;
  }
}
