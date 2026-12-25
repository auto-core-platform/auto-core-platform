import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import type {
  FiskalyAccountRef,
  FiskalyCredentialResolver,
} from '../common/fiskaly/fiskaly-credentials.js';
import {
  FISKALY_HTTP_TIMEOUT_MS,
  fiskalyHttp,
  FiskalyTransportError,
  type FiskalyFetch,
} from '../common/fiskaly/fiskaly-http.js';
import {
  FiskalyAuthError,
  FiskalyTokenClient,
} from '../common/fiskaly/fiskaly-token.client.js';
import type {
  FiskalySignAtProvider,
  FiskalySignAtProviderResult,
} from './fiskaly-sign-at.types.js';
import {
  isFiskalySignAtLiveEnabled,
  SETTLEMENT_ERROR_CODES,
} from './settlement.constants.js';

/** Fixed on purpose: API keys are only ever sent to this host. TEST and LIVE differ by key. */
export const FISKALY_SIGN_AT_BASE_URL = 'https://rksv.fiskaly.com';

function unavailable(message: string): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: SETTLEMENT_ERROR_CODES.ACP_RKSV_UNAVAILABLE,
    message,
  });
}

/**
 * Sign and retrieve against fiskaly SIGN AT. No request leaves the process unless
 * `FISKALY_SIGN_AT_LIVE_ENABLED=true` and the register's secret ref resolves.
 */
@Injectable()
export class FiskalySignAtHttpAdapter implements FiskalySignAtProvider {
  private readonly tokens: FiskalyTokenClient;

  constructor(
    private readonly resolveCredentials: FiskalyCredentialResolver | null,
    private readonly fetchImpl: FiskalyFetch = fetch,
    private readonly timeoutMs = FISKALY_HTTP_TIMEOUT_MS,
  ) {
    this.tokens = new FiskalyTokenClient(
      `${FISKALY_SIGN_AT_BASE_URL}/api/v1/auth`,
      fetchImpl,
      timeoutMs,
    );
  }

  isLiveConfigured(): boolean {
    return isFiskalySignAtLiveEnabled() && this.resolveCredentials !== null;
  }

  async hasCredentials(account: FiskalyAccountRef): Promise<boolean> {
    return (await this.resolveCredentials?.(account)) != null;
  }

  signReceipt(params: {
    account: FiskalyAccountRef;
    cashRegisterId: string;
    receiptId: string;
    body: Record<string, unknown>;
  }): Promise<FiskalySignAtProviderResult> {
    return this.call('PUT', params, params.body);
  }

  retrieveReceipt(params: {
    account: FiskalyAccountRef;
    cashRegisterId: string;
    receiptId: string;
  }): Promise<FiskalySignAtProviderResult> {
    return this.call('GET', params);
  }

  private async call(
    method: 'PUT' | 'GET',
    params: {
      account: FiskalyAccountRef;
      cashRegisterId: string;
      receiptId: string;
    },
    body?: Record<string, unknown>,
  ): Promise<FiskalySignAtProviderResult> {
    if (!this.isLiveConfigured()) {
      throw unavailable('fiskaly SIGN AT live signing is switched off.');
    }
    const credentials = await this.resolveCredentials!(params.account);
    if (!credentials) {
      throw unavailable(
        'fiskaly SIGN AT credentials are not available for this register.',
      );
    }
    const url = `${FISKALY_SIGN_AT_BASE_URL}/api/v1/cash-register/${encodeURIComponent(params.cashRegisterId)}/receipt/${encodeURIComponent(params.receiptId)}`;
    try {
      const response = await this.tokens.send(credentials, (accessToken) =>
        fiskalyHttp(
          this.fetchImpl,
          url,
          { method, accessToken, body },
          this.timeoutMs,
        ),
      );
      return { kind: 'http', ...response };
    } catch (error) {
      if (error instanceof FiskalyTransportError) {
        return { kind: 'transport', transport: error.transport };
      }
      if (error instanceof FiskalyAuthError) {
        throw unavailable(error.message);
      }
      throw error;
    }
  }
}
