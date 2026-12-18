import { Logger } from '@nestjs/common';
import { mapAutosignError, type AutosignOperation } from './autosign-errors.js';
import {
  OUTBOUND_TIMEOUT_ERROR,
  type OutboundHttpNetwork,
} from '../../common/net/outbound-network.js';
import {
  checkOutboundUrl,
  isBlockedOutboundAddress,
  OUTBOUND_HTTPS_PORT,
} from '../../common/net/outbound-target-policy.js';
import {
  SignatureProviderError,
  type SignatureProviderConnection,
} from '../../signature/signature-provider.port.js';

export const AUTOSIGN_CONNECT_TIMEOUT_MS = 10_000;
export const AUTOSIGN_REQUEST_TIMEOUT_MS = 30_000;
export const AUTOSIGN_TRANSFER_TIMEOUT_MS = 60_000;
const DNS_TIMEOUT_MS = 10_000;
const MAX_JSON_BYTES = 16 * 1024 * 1024;
const MAX_DOCUMENT_BYTES = 64 * 1024 * 1024;

export type AutosignCall = {
  operation: AutosignOperation;
  method: 'GET' | 'PUT' | 'POST';
  path: string;
  query?: string;
  body?: unknown;
  /** Upload and download of documents get the long deadline. */
  transfer?: boolean;
  binaryResponse?: boolean;
};

/**
 * Stateless HTTP client for autosign API v1: Basic auth, HTTPS on port 443 only, every DNS answer public and
 * pinned, no redirects. It logs the operation, status and autosign code only: never keys, URLs, bodies or messages.
 */
export class AutosignHttpClient {
  private readonly logger = new Logger(AutosignHttpClient.name);

  constructor(private readonly network: OutboundHttpNetwork) {}

  async call(
    connection: SignatureProviderConnection,
    call: AutosignCall,
  ): Promise<Buffer> {
    const target = checkOutboundUrl(connection.baseUrl);
    if (!target.ok) {
      throw this.failed(call, 'TARGET_BLOCKED', 'TARGET_BLOCKED');
    }
    const address = await this.resolvePublicAddress(call, target.hostname);
    const basePath = target.url.pathname.replace(/\/+$/, '');
    const credentials = Buffer.from(
      `${connection.userId}:${connection.apiKey}`,
    ).toString('base64');
    const response = await this.send(call, {
      address,
      hostname: target.hostname,
      path: `${basePath}${call.path}${call.query ? `?${call.query}` : ''}`,
      credentials,
    });
    if (response.status >= 200 && response.status < 300) {
      return response.body;
    }
    const error = mapAutosignError(
      call.operation,
      response.status,
      response.body,
    );
    this.logger.warn(
      `autosign ${call.operation} failed: ${error.type} status=${response.status} code=${error.providerCode ?? '-'}`,
    );
    throw error;
  }

  /** One pinned exchange; transport failures become retryable provider errors without the raw error text. */
  private async send(
    call: AutosignCall,
    target: {
      address: string;
      hostname: string;
      path: string;
      credentials: string;
    },
  ): Promise<{ status: number; body: Buffer }> {
    try {
      return await this.network.request({
        address: target.address,
        hostname: target.hostname,
        port: Number(OUTBOUND_HTTPS_PORT),
        method: call.method,
        path: target.path,
        headers: {
          authorization: `Basic ${target.credentials}`,
          accept: 'application/json',
          'user-agent': 'auto-core-platform-autosign/1',
          ...(call.body === undefined
            ? {}
            : { 'content-type': 'application/json' }),
        },
        body: call.body === undefined ? undefined : JSON.stringify(call.body),
        signal: AbortSignal.timeout(
          call.transfer
            ? AUTOSIGN_TRANSFER_TIMEOUT_MS
            : AUTOSIGN_REQUEST_TIMEOUT_MS,
        ),
        connectTimeoutMs: AUTOSIGN_CONNECT_TIMEOUT_MS,
        maxResponseBytes: call.binaryResponse
          ? MAX_DOCUMENT_BYTES
          : MAX_JSON_BYTES,
      });
    } catch (error) {
      const timeout =
        error instanceof Error && error.message === OUTBOUND_TIMEOUT_ERROR;
      throw this.failed(
        call,
        'PROVIDER_UNAVAILABLE',
        timeout ? 'TIMEOUT' : 'NETWORK_ERROR',
      );
    }
  }

  /** Every DNS answer must be public, not only the first; the socket is pinned to the vetted address. */
  private async resolvePublicAddress(
    call: AutosignCall,
    hostname: string,
  ): Promise<string> {
    let addresses: string[];
    try {
      addresses = await this.network.resolve(
        hostname,
        AbortSignal.timeout(DNS_TIMEOUT_MS),
      );
    } catch {
      throw this.failed(call, 'PROVIDER_UNAVAILABLE', 'DNS_ERROR');
    }
    if (addresses.length === 0 || addresses.some(isBlockedOutboundAddress)) {
      throw this.failed(call, 'TARGET_BLOCKED', 'TARGET_BLOCKED');
    }
    return addresses[0];
  }

  private failed(
    call: AutosignCall,
    type: 'TARGET_BLOCKED' | 'PROVIDER_UNAVAILABLE',
    code: string,
  ): SignatureProviderError {
    this.logger.warn(`autosign ${call.operation} failed: ${type} ${code}`);
    return new SignatureProviderError(type, code, null);
  }
}
