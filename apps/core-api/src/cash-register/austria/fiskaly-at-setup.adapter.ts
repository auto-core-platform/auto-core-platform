/**
 * Setup calls against fiskaly: the management API for one managed organization per legal entity,
 * and SIGN AT for FinanzOnline user, signature unit, register, receipts and data log (AUT-4498).
 *
 * Every step reads first and only then changes, so it can be repeated after a lost answer.
 * No request, response body or provider message leaves this file in an error.
 */
import { randomUUID } from 'node:crypto';
import type {
  FiskalyFetch,
  FiskalyHttpResponse,
} from '../../common/fiskaly/fiskaly-http.js';
import {
  FISKALY_HTTP_TIMEOUT_MS,
  fiskalyHttp,
} from '../../common/fiskaly/fiskaly-http.js';
import { FiskalyTokenClient } from '../../common/fiskaly/fiskaly-token.client.js';
import { FISKALY_SIGN_AT_BASE_URL } from '../../settlement/fiskaly-sign-at-http.adapter.js';
import { isFiskalySignAtLiveEnabled } from '../../settlement/settlement.constants.js';
import {
  AtProviderError,
  type AtAccountCredentials,
  type AtProviderReceipt,
  type AtRegisterInfo,
  type AtSellerIdentity,
  type AustrianSetupProvider,
  type FinanzOnlineUser,
} from './austrian-setup.types.js';

/** Fixed on purpose, like the SIGN AT host: keys are only ever sent to these two. */
export const FISKALY_MANAGEMENT_BASE_URL =
  'https://dashboard.fiskaly.com/api/v0';
const SIGN_AT = `${FISKALY_SIGN_AT_BASE_URL}/api/v1`;

type Step = keyof AustrianSetupProvider;
type Body = Record<string, unknown>;

type ManagementAccount = AtAccountCredentials & { organizationId: string };

type ManagementCall = (
  method: string,
  path: string,
  body?: Body,
) => Promise<FiskalyHttpResponse>;

const PAGE_SIZE = 100;

/** A customer waits at the till: the answer is due within 5 seconds (AUT-4499). */
const PAYMENT_TIMEOUT_MS = 5_000;

function receiptPath(registerId: string, receiptId: string): string {
  return `/cash-register/${encodeURIComponent(registerId)}/receipt/${encodeURIComponent(receiptId)}`;
}

const REGISTER_STEPS = [
  ['CREATED', 'REGISTERED'],
  ['REGISTERED', 'INITIALIZED'],
] as const;

function managementAccount(raw: string | undefined): ManagementAccount | null {
  try {
    const value = JSON.parse(raw ?? '') as Partial<ManagementAccount> | null;
    return value?.apiKey && value.apiSecret && value.organizationId
      ? (value as ManagementAccount)
      : null;
  } catch {
    return null;
  }
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

/** VAT IDs are often written with spaces; the provider takes none. */
function compact(value: string | null): string | null {
  return value ? value.replaceAll(/\s/g, '') : null;
}

function registerInfo(register: Body | null): Partial<AtRegisterInfo> {
  const env = register?._env;
  return {
    serialNumber: text(register?.serial_number) ?? undefined,
    env: env === 'TEST' || env === 'LIVE' ? env : undefined,
  };
}

function rows(body: Body | null): Body[] {
  return Array.isArray(body?.data) ? (body.data as Body[]) : [];
}

/** FinanzOnline's check of a receipt, as the provider reports it. */
function checkOf(receipt: Body): AtProviderReceipt['check'] {
  const validations = Array.isArray(receipt.fon_validations)
    ? (receipt.fon_validations as Body[])
    : [];
  const results = validations.map((entry) => text(entry.validation_result));
  if (results.includes('SUCCESS')) return 'OK';
  return results.some(Boolean) ? 'FAILED' : 'PENDING';
}

const RECEIPT_TYPES: AtProviderReceipt['type'][] = [
  'INITIALIZATION',
  'MONTHLY_CLOSE',
  'YEARLY_CLOSE',
  'DECOMMISSION',
  'SIGNATURE_CREATION_UNIT_FAULT_CLEARANCE',
];

function providerReceipt(body: Body): AtProviderReceipt | null {
  const type = RECEIPT_TYPES.find((value) => value === body.receipt_type);
  const id = text(body._id);
  if (!type || !id) return null;
  return {
    id,
    type,
    number: String(body.receipt_number),
    signedAt: new Date(Number(body.time_signature) * 1000),
    check: checkOf(body),
    answer: body,
  };
}

export class FiskalyAtSetupAdapter implements AustrianSetupProvider {
  private readonly tokens: FiskalyTokenClient;
  private readonly managementTokens: FiskalyTokenClient;

  constructor(
    private readonly fetchImpl: FiskalyFetch = fetch,
    private readonly env: NodeJS.ProcessEnv = process.env,
    private readonly timeoutMs = FISKALY_HTTP_TIMEOUT_MS,
  ) {
    this.tokens = new FiskalyTokenClient(
      `${SIGN_AT}/auth`,
      fetchImpl,
      timeoutMs,
    );
    this.managementTokens = new FiskalyTokenClient(
      `${FISKALY_MANAGEMENT_BASE_URL}/auth`,
      fetchImpl,
      timeoutMs,
    );
  }

  async ensureOrganization(seller: AtSellerIdentity) {
    const step: Step = 'ensureOrganization';
    const account = managementAccount(
      this.env.FISKALY_MANAGEMENT_CREDENTIALS_JSON,
    );
    if (!account) throw new AtProviderError('not_configured', step);
    const call: ManagementCall = async (method, path, body) =>
      this.ok(
        step,
        await this.call(step, this.managementTokens, account, {
          url: `${FISKALY_MANAGEMENT_BASE_URL}${path}`,
          method,
          body,
        }),
      );

    const existing = await this.findOrganization(call, account, seller);
    const organizationId = text(
      (existing ?? (await this.createOrganization(call, account, seller)))?._id,
    );
    if (!organizationId) throw new AtProviderError('unavailable', step);
    const credentials = await this.issueKey(call, account, organizationId);
    return { organizationId, credentials };
  }

  private async createOrganization(
    call: ManagementCall,
    account: ManagementAccount,
    seller: AtSellerIdentity,
  ): Promise<Body | null> {
    const created = await call('POST', '/organizations', {
      name: seller.name,
      address_line1: seller.street ?? undefined,
      zip: seller.zip ?? undefined,
      town: seller.city ?? undefined,
      country_code: 'AUT',
      vat_id: compact(seller.vatId) ?? undefined,
      managed_by_organization_id: account.organizationId,
      metadata: { acp_legal_entity_id: seller.legalEntityId },
    });
    return created.body;
  }

  /** The secret of a key is shown once, so a lost answer is followed by a new key. */
  private async issueKey(
    call: ManagementCall,
    account: ManagementAccount,
    organizationId: string,
  ): Promise<AtAccountCredentials> {
    const { body } = await call(
      'POST',
      `/organizations/${organizationId}/api-keys`,
      {
        // At most 30 characters, and unique: an earlier key may exist unseen.
        name: `acp-${randomUUID().replaceAll('-', '').slice(0, 24)}`,
        status: 'enabled',
        managed_by_organization_id: account.organizationId,
      },
    );
    const apiKey = text(body?.key);
    const apiSecret = text(body?.secret);
    if (!apiKey || !apiSecret) {
      throw new AtProviderError('unavailable', 'ensureOrganization');
    }
    return { apiKey, apiSecret };
  }

  /** All legal entities share one managing account, so the list is read in pages. */
  private async findOrganization(
    call: ManagementCall,
    account: ManagementAccount,
    seller: AtSellerIdentity,
  ): Promise<Body | undefined> {
    const filter = `managed_by_organization_id=${encodeURIComponent(account.organizationId)}`;
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const page = rows(
        (
          await call(
            'GET',
            `/organizations?${filter}&limit=${PAGE_SIZE}&offset=${offset}`,
          )
        ).body,
      );
      const found = page.find(
        (row) =>
          (row.metadata as Body | undefined)?.acp_legal_entity_id ===
          seller.legalEntityId,
      );
      if (found || page.length < PAGE_SIZE) return found;
    }
  }

  async authenticateFinanzOnline(
    credentials: AtAccountCredentials,
    user: FinanzOnlineUser,
  ): Promise<void> {
    const step: Step = 'authenticateFinanzOnline';
    this.ok(
      step,
      await this.signAt(step, credentials, 'PUT', '/fon/auth', {
        fon_participant_id: user.participantId,
        fon_user_id: user.userId,
        fon_user_pin: user.pin,
      }),
    );
  }

  async ensureSignatureUnit(
    credentials: AtAccountCredentials,
    unitId: string,
    seller: AtSellerIdentity,
  ): Promise<void> {
    const step: Step = 'ensureSignatureUnit';
    const path = `/signature-creation-unit/${encodeURIComponent(unitId)}`;
    const unit =
      (await this.read(step, credentials, path)) ??
      this.ok(
        step,
        await this.signAt(step, credentials, 'PUT', path, {
          legal_entity_id: seller.vatId
            ? { vat_id: compact(seller.vatId) }
            : { tax_id: seller.taxNumber },
          legal_entity_name: seller.name,
        }),
      ).body;
    // The provider can need a moment to create the unit: repeat the setup then.
    if (unit?.state === 'PENDING')
      throw new AtProviderError('unavailable', step);
    if (unit?.state !== 'INITIALIZED') {
      await this.changeState(step, credentials, path, 'INITIALIZED');
    }
  }

  async ensureRegister(
    credentials: AtAccountCredentials,
    registerId: string,
    description: string,
  ): Promise<AtRegisterInfo> {
    const step: Step = 'ensureRegister';
    const path = `/cash-register/${encodeURIComponent(registerId)}`;
    const found =
      (await this.read(step, credentials, path)) ??
      this.ok(
        step,
        await this.signAt(step, credentials, 'PUT', path, { description }),
      ).body;
    const register = await this.initialize(credentials, path, found);
    // An ended register must not count as set up again.
    if (register?.state === 'DECOMMISSIONED') {
      throw new AtProviderError('rejected', step);
    }
    const { serialNumber, env } = registerInfo(register);
    if (register?.state !== 'INITIALIZED' || !serialNumber || !env) {
      throw new AtProviderError('unavailable', step);
    }
    return { serialNumber, env };
  }

  /** CREATED goes to REGISTERED, then to INITIALIZED, which signs the start receipt. */
  private async initialize(
    credentials: AtAccountCredentials,
    path: string,
    found: Body | null,
  ): Promise<Body | null> {
    let register = found;
    for (const [from, to] of REGISTER_STEPS) {
      if (register?.state !== from) continue;
      register = await this.changeState(
        'ensureRegister',
        credentials,
        path,
        to,
      );
    }
    return register;
  }

  async listProviderReceipts(
    credentials: AtAccountCredentials,
    registerId: string,
  ): Promise<AtProviderReceipt[]> {
    const step: Step = 'listProviderReceipts';
    const base = `/cash-register/${encodeURIComponent(registerId)}/receipt`;
    const found: AtProviderReceipt[] = [];
    for (const type of RECEIPT_TYPES) {
      const listed = this.ok(
        step,
        await this.signAt(
          step,
          credentials,
          'GET',
          `${base}?receipt_types=${type}`,
        ),
      );
      for (const row of rows(listed.body)) {
        const receipt = providerReceipt(row);
        if (receipt?.type === type) found.push(receipt);
      }
    }
    return found;
  }

  async decommissionRegister(
    credentials: AtAccountCredentials,
    registerId: string,
  ): Promise<Partial<AtRegisterInfo> | null> {
    const step: Step = 'decommissionRegister';
    const path = `/cash-register/${encodeURIComponent(registerId)}`;
    const register = await this.read(step, credentials, path);
    if (!register) return null;
    if (register.state !== 'DECOMMISSIONED') {
      await this.changeState(step, credentials, path, 'DECOMMISSIONED');
    }
    return registerInfo(register);
  }

  async exportDataLog(
    credentials: AtAccountCredentials,
    registerId: string,
    period?: { from: Date; to: Date },
  ): Promise<string> {
    const step: Step = 'exportDataLog';
    const seconds = (time: Date) => Math.floor(time.getTime() / 1000);
    const query = period
      ? `?start_time_signature=${seconds(period.from)}&end_time_signature=${seconds(period.to)}`
      : '';
    const exported = this.ok(
      step,
      await this.signAt(
        step,
        credentials,
        'GET',
        `/cash-register/${encodeURIComponent(registerId)}/export${query}`,
      ),
    );
    if (!exported.body) throw new AtProviderError('unavailable', step);
    return JSON.stringify(exported.body);
  }

  async listAllReceipts(
    credentials: AtAccountCredentials,
    registerId: string,
  ): Promise<Body[]> {
    const step: Step = 'listAllReceipts';
    const base = `/cash-register/${encodeURIComponent(registerId)}/receipt`;
    const found: Body[] = [];
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const page = rows(
        this.ok(
          step,
          await this.signAt(
            step,
            credentials,
            'GET',
            `${base}?limit=${PAGE_SIZE}&offset=${offset}`,
          ),
        ).body,
      );
      found.push(...page);
      if (page.length < PAGE_SIZE) return found;
    }
  }

  async signZeroReceipt(
    credentials: AtAccountCredentials,
    registerId: string,
    receiptId: string,
    month: string,
  ): Promise<void> {
    const step: Step = 'signZeroReceipt';
    // The body stays the same for one id, so a repeat returns the receipt already signed.
    this.ok(
      step,
      await this.signAt(
        step,
        credentials,
        'PUT',
        `/cash-register/${encodeURIComponent(registerId)}/receipt/${encodeURIComponent(receiptId)}`,
        {
          receipt_type: 'NORMAL',
          schema: {
            standard_v1: {
              amounts_per_vat_rate: [{ vat_rate: 'ZERO', amount: '0.00' }],
              line_items: [
                { quantity: '1', text: 'Nullbeleg', price_per_unit: '0.00' },
              ],
            },
          },
          metadata: { acp_period: month },
        },
      ),
    );
  }

  async signReceipt(
    credentials: AtAccountCredentials,
    registerId: string,
    receiptId: string,
    body: Body,
  ): Promise<Body> {
    const step: Step = 'signReceipt';
    const signed = this.ok(
      step,
      await this.signAt(
        step,
        credentials,
        'PUT',
        receiptPath(registerId, receiptId),
        body,
        PAYMENT_TIMEOUT_MS,
      ),
    ).body;
    // Without the receipt itself nothing is known to be signed.
    if (!text(signed?._id)) throw new AtProviderError('unavailable', step);
    return signed!;
  }

  async retrieveReceipt(
    credentials: AtAccountCredentials,
    registerId: string,
    receiptId: string,
  ): Promise<Body | null> {
    const step: Step = 'retrieveReceipt';
    const response = await this.signAt(
      step,
      credentials,
      'GET',
      receiptPath(registerId, receiptId),
      undefined,
      PAYMENT_TIMEOUT_MS,
    );
    if (response.status === 404) return null;
    const found = this.ok(step, response).body;
    if (!text(found?._id)) throw new AtProviderError('unavailable', step);
    return found;
  }

  async setRegisterState(
    credentials: AtAccountCredentials,
    registerId: string,
    state: 'OUTAGE' | 'INITIALIZED',
  ): Promise<void> {
    const step: Step = 'setRegisterState';
    const path = `/cash-register/${encodeURIComponent(registerId)}`;
    const register = await this.read(step, credentials, path);
    if (register?.state === state) return;
    await this.changeState(step, credentials, path, state);
  }

  /** `null` when the provider does not know the resource yet. */
  private async read(
    step: Step,
    credentials: AtAccountCredentials,
    path: string,
  ): Promise<Body | null> {
    const response = await this.signAt(step, credentials, 'GET', path);
    return response.status === 404 ? null : this.ok(step, response).body;
  }

  private async changeState(
    step: Step,
    credentials: AtAccountCredentials,
    path: string,
    state: string,
  ): Promise<Body | null> {
    return this.ok(
      step,
      await this.signAt(step, credentials, 'PATCH', path, { state }),
    ).body;
  }

  private signAt(
    step: Step,
    credentials: AtAccountCredentials,
    method: string,
    path: string,
    body?: Body,
    timeoutMs?: number,
  ) {
    return this.call(step, this.tokens, credentials, {
      url: `${SIGN_AT}${path}`,
      method,
      body,
      timeoutMs,
    });
  }

  private async call(
    step: Step,
    tokens: FiskalyTokenClient,
    credentials: AtAccountCredentials,
    request: { url: string; method: string; body?: Body; timeoutMs?: number },
  ): Promise<FiskalyHttpResponse> {
    if (!isFiskalySignAtLiveEnabled()) {
      throw new AtProviderError('not_configured', step);
    }
    try {
      return await tokens.send(credentials, (accessToken) =>
        fiskalyHttp(
          this.fetchImpl,
          request.url,
          { method: request.method, accessToken, body: request.body },
          Math.min(this.timeoutMs, request.timeoutMs ?? this.timeoutMs),
        ),
      );
    } catch {
      // Transport or authentication failure; the cause is dropped on purpose.
      throw new AtProviderError('unavailable', step);
    }
  }

  /** A 4xx answer is a refusal; anything else that is not success can be tried again. */
  private ok(step: Step, response: FiskalyHttpResponse): FiskalyHttpResponse {
    const { status } = response;
    if (status >= 200 && status < 300) return response;
    const refused = status >= 400 && status < 500 && status !== 429;
    throw new AtProviderError(
      refused ? 'rejected' : 'unavailable',
      step,
      status,
    );
  }
}
