/**
 * fiskaly JWT handling. SIGN AT and SIGN DE share the auth contract; only the URL differs.
 * Tokens stay in process memory and never reach a log, an error or the database.
 */
import type { FiskalyCredentials } from './fiskaly-credentials.js';
import {
  fiskalyHttp,
  type FiskalyFetch,
  type FiskalyHttpResponse,
} from './fiskaly-http.js';

/** Renew this long before the provider's expiry. */
const EXPIRY_MARGIN_SECONDS = 60;

/** Authentication failed, so the call it was meant for has not changed anything. */
export class FiskalyAuthError extends Error {
  constructor() {
    super('fiskaly authentication failed.');
    this.name = 'FiskalyAuthError';
  }
}

type Tokens = {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number;
};

function toTokens(body: Record<string, unknown> | null): Tokens | null {
  if (typeof body?.access_token !== 'string') return null;
  const lifetime = body.access_token_expires_in;
  return {
    accessToken: body.access_token,
    refreshToken:
      typeof body.refresh_token === 'string' ? body.refresh_token : null,
    expiresAt:
      typeof lifetime === 'number'
        ? Date.now() + (lifetime - EXPIRY_MARGIN_SECONDS) * 1000
        : Number.POSITIVE_INFINITY,
  };
}

export class FiskalyTokenClient {
  private readonly tokens = new Map<string, Tokens>();

  constructor(
    private readonly authUrl: string,
    private readonly fetchImpl: FiskalyFetch,
    private readonly timeoutMs: number,
    /** Sees every new token answer and throws to refuse it; a refused token is not kept. */
    private readonly acceptToken?: (body: Record<string, unknown>) => void,
  ) {}

  /**
   * Runs `request` with a bearer token; on `401` renews the token and repeats it once.
   * A `deadline` (epoch ms) also limits the logins made on the way.
   */
  async send(
    credentials: FiskalyCredentials,
    request: (accessToken: string) => Promise<FiskalyHttpResponse>,
    deadline = Number.POSITIVE_INFINITY,
  ): Promise<FiskalyHttpResponse> {
    const cached = this.tokens.get(credentials.apiKey);
    const accessToken =
      cached && cached.expiresAt > Date.now()
        ? cached.accessToken
        : await this.renew(credentials, deadline);
    const response = await request(accessToken);
    if (response.status !== 401) return response;
    return request(await this.renew(credentials, deadline));
  }

  /** Refresh token first; a refused refresh token falls back to key and secret. */
  private async renew(
    credentials: FiskalyCredentials,
    deadline: number,
  ): Promise<string> {
    const refreshToken = this.tokens.get(credentials.apiKey)?.refreshToken;
    this.tokens.delete(credentials.apiKey);
    let response = refreshToken
      ? await this.authenticate({ refresh_token: refreshToken }, deadline)
      : null;
    if (!response || response.status === 401) {
      response = await this.authenticate(
        { api_key: credentials.apiKey, api_secret: credentials.apiSecret },
        deadline,
      );
    }
    const tokens = response.status === 200 ? toTokens(response.body) : null;
    if (!tokens) throw new FiskalyAuthError();
    this.acceptToken?.(response.body!);
    this.tokens.set(credentials.apiKey, tokens);
    return tokens.accessToken;
  }

  private async authenticate(
    body: Record<string, string>,
    deadline: number,
  ): Promise<FiskalyHttpResponse> {
    try {
      return await fiskalyHttp(
        this.fetchImpl,
        this.authUrl,
        { method: 'POST', body },
        Math.max(1, Math.min(this.timeoutMs, deadline - Date.now())),
      );
    } catch {
      throw new FiskalyAuthError();
    }
  }
}
