/**
 * HTTP adapter for fiskaly SIGN DE V2 (contract 2.2.3), called only from the server (AUT-4492).
 *
 * No request leaves the process unless `FISKALY_SIGN_DE_ENABLED=true`; a `LIVE` register also
 * needs `FISKALY_SIGN_DE_LIVE_ENABLED=true`. Nothing here logs, and no request, response body
 * or provider message leaves this file in an error.
 */
import {
  createEnvFiskalyCredentialResolver,
  type FiskalyCredentialResolver,
  type FiskalyCredentials,
} from '../../common/fiskaly/fiskaly-credentials.js';
import {
  fiskalyHttp,
  fiskalyHttpFile,
  type FiskalyFetch,
  type FiskalyHttpResponse,
} from '../../common/fiskaly/fiskaly-http.js';
import { FiskalyTokenClient } from '../../common/fiskaly/fiskaly-token.client.js';
import {
  TseProviderError,
  type GermanTseProvider,
  type TseAmounts,
  type TseEnv,
  type TseExport,
  type TsePeriod,
  type TseRegisterRef,
  type TseSetup,
  type TseTransaction,
  type TseUnitInfo,
} from './german-tse.types.js';

/** Fixed on purpose: API keys are only ever sent to this host. TEST and LIVE differ by key. */
export const FISKALY_SIGN_DE_BASE_URL =
  'https://kassensichv-middleware.fiskaly.com';
const API = `${FISKALY_SIGN_DE_BASE_URL}/api/v2`;

export const TSE_SIGNING_TIMEOUT_MS = 5_000;
/** The provider asks for at least 30 seconds when a TSS is deployed. */
export const TSE_SETUP_TIMEOUT_MS = 30_000;

type Step = keyof GermanTseProvider;
type Body = Record<string, unknown>;
type Target = TseTransaction['state'];

type Call = {
  step: Step;
  register: TseRegisterRef;
  method: 'GET' | 'PUT' | 'PATCH' | 'POST';
  path: string;
  body?: Body;
};

const EXPORT_STATES: TseExport['state'][] = [
  'PENDING',
  'WORKING',
  'COMPLETED',
  'CANCELLED',
  'ERROR',
];

function text(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

/** The contract names a string, but the answer to a PUT carries the counter as a number. */
function counterText(value: unknown): string | null {
  return typeof value === 'number' ? String(value) : text(value);
}

function object(value: unknown): Body {
  return value && typeof value === 'object' ? (value as Body) : {};
}

function seconds(value: unknown): Date | null {
  return typeof value === 'number' ? new Date(value * 1000) : null;
}

function providerCode(body: Body | null): string | undefined {
  const code = text(body?.code);
  return code && /^E_[A-Z0-9_]+$/.test(code) ? code : undefined;
}

/** A 4xx answer is a refusal; anything else that is not success can be tried again. */
function ok(
  step: Step,
  response: FiskalyHttpResponse,
): FiskalyHttpResponse & { body: Body | null } {
  const { status, body } = response;
  if (status >= 200 && status < 300) return response;
  const refused = status >= 400 && status < 500 && status !== 429;
  throw new TseProviderError(
    refused ? 'rejected' : 'unavailable',
    step,
    status,
    providerCode(body),
  );
}

function assertEnv(step: Step, register: TseRegisterRef, body: Body) {
  if (body._env !== register.env) {
    throw new TseProviderError('environment_mismatch', step);
  }
}

function transaction(
  step: Step,
  register: TseRegisterRef,
  body: Body | null,
): TseTransaction {
  const answer = body ?? {};
  assertEnv(step, register, answer);
  const signature = object(answer.signature);
  const id = text(answer._id);
  const state = (['ACTIVE', 'FINISHED', 'CANCELLED'] as const).find(
    (value) => value === answer.state,
  );
  const startedAt = seconds(answer.time_start);
  const value = text(signature.value);
  const counter = counterText(signature.counter);
  if (!id || !state || !startedAt || !value || !counter) {
    throw new TseProviderError('unavailable', step);
  }
  return {
    id,
    state,
    env: register.env,
    number: Number(answer.number),
    startedAt,
    endedAt: seconds(answer.time_end),
    clientSerialNumber: String(answer.client_serial_number),
    tssSerialNumber: String(answer.tss_serial_number),
    signature: {
      value,
      counter,
      algorithm: String(signature.algorithm),
      publicKey: String(signature.public_key),
    },
    timestampFormat: text(object(answer.log).timestamp_format),
    qrCodeData: text(answer.qr_code_data),
  };
}

function tssPath(register: TseRegisterRef): string {
  return `/tss/${encodeURIComponent(register.tssId)}`;
}

function clientPath(register: TseRegisterRef): string {
  return `${tssPath(register)}/client/${encodeURIComponent(register.clientId)}`;
}

function txPath(register: TseRegisterRef, id: string): string {
  return `${tssPath(register)}/tx/${encodeURIComponent(id)}`;
}

function exportPath(register: TseRegisterRef, id: string): string {
  return `${tssPath(register)}/export/${encodeURIComponent(id)}`;
}

/** A cancelled transaction needs a process type as well: `AVBelegabbruch` without amounts. */
const ABORTED_RECEIPT: Body = {
  standard_v1: {
    receipt: {
      receipt_type: 'ABORT',
      amounts_per_vat_rate: [],
      amounts_per_payment_type: [],
    },
  },
};

function receiptSchema(amounts: TseAmounts): Body {
  return {
    standard_v1: {
      receipt: {
        receipt_type: 'RECEIPT',
        amounts_per_vat_rate: amounts.perVatRate.map((row) => ({
          vat_rate: row.vatRate,
          amount: row.amount,
        })),
        amounts_per_payment_type: amounts.perPaymentType.map((row) => ({
          payment_type: row.paymentType,
          amount: row.amount,
        })),
      },
    },
  };
}

export class FiskalySignDeAdapter implements GermanTseProvider {
  /** One token cache per environment, so keys of the other one are refused at login. */
  private readonly tokens: Record<TseEnv, FiskalyTokenClient>;

  constructor(
    private readonly resolveCredentials: FiskalyCredentialResolver = createEnvFiskalyCredentialResolver(),
    private readonly fetchImpl: FiskalyFetch = fetch,
    private readonly env: NodeJS.ProcessEnv = process.env,
  ) {
    const client = (expected: TseEnv) =>
      new FiskalyTokenClient(
        `${API}/auth`,
        fetchImpl,
        TSE_SETUP_TIMEOUT_MS,
        (body) => {
          const actual = object(body.access_token_claims).env;
          if (actual !== undefined && actual !== expected) {
            throw new TseProviderError('environment_mismatch', 'authenticate');
          }
        },
      );
    this.tokens = { TEST: client('TEST'), LIVE: client('LIVE') };
  }

  async setUp(register: TseRegisterRef, setup: TseSetup): Promise<void> {
    const adminPuk = await this.deployTss(register, setup);
    const client = await this.read('setUp', register, clientPath(register));
    if (adminPuk === null && client) {
      this.assertRegistered(register, client);
      return;
    }
    try {
      if (adminPuk !== null) {
        await this.admin(register, 'PATCH', '/admin', {
          admin_puk: adminPuk,
          new_admin_pin: setup.adminPin,
        });
      }
      await this.admin(register, 'POST', '/admin/auth', {
        admin_pin: setup.adminPin,
      });
      if (adminPuk !== null) {
        await this.changeTssState(register, 'INITIALIZED');
      }
      this.assertRegistered(
        register,
        client ??
          (
            await this.setupCall(register, 'PUT', clientPath(register), {
              serial_number: setup.serialNumber,
            })
          ).body,
      );
    } finally {
      // The admin session ends with the token anyway; a failed logout changes nothing.
      await this.setupCall(
        register,
        'POST',
        `${tssPath(register)}/admin/logout`,
        {},
      ).catch(() => undefined);
    }
  }

  /** Brings the TSS to UNINITIALIZED. The PUK while it still has to be initialized, else null. */
  private async deployTss(
    register: TseRegisterRef,
    setup: TseSetup,
  ): Promise<string | null> {
    const { tss, adminPuk } = await this.findOrCreateTss(register, setup);
    assertEnv('setUp', register, tss);
    if (tss.state === 'INITIALIZED') return null;
    if (tss.state !== 'CREATED' && tss.state !== 'UNINITIALIZED') {
      throw new TseProviderError('rejected', 'setUp');
    }
    if (!adminPuk) throw new TseProviderError('admin_puk_missing', 'setUp');
    if (tss.state === 'CREATED') {
      await this.changeTssState(register, 'UNINITIALIZED');
    }
    return adminPuk;
  }

  /**
   * A new TSS hands out its PUK; the caller has it stored before anything else happens. While the
   * TSS is still CREATED the same request can be repeated and answers with the PUK again, so a lost
   * answer never needs a second TSS.
   */
  private async findOrCreateTss(
    register: TseRegisterRef,
    setup: TseSetup,
  ): Promise<{ tss: Body; adminPuk?: string }> {
    const path = tssPath(register);
    const known = await this.read('setUp', register, path);
    if (known && (known.state !== 'CREATED' || setup.adminPuk)) {
      return { tss: known, adminPuk: setup.adminPuk };
    }
    const tss = (await this.setupCall(register, 'PUT', path, {})).body ?? {};
    assertEnv('setUp', register, tss);
    const adminPuk = text(tss.admin_puk) ?? undefined;
    if (adminPuk) await setup.keepAdminPuk(adminPuk);
    return { tss, adminPuk };
  }

  async readUnit(register: TseRegisterRef): Promise<TseUnitInfo> {
    const tss = await this.read('readUnit', register, tssPath(register));
    assertEnv('readUnit', register, tss ?? {});
    return {
      serialNumber: text(tss?.serial_number),
      certificationId: text(tss?.bsi_certification_id),
    };
  }

  async deregisterClient(register: TseRegisterRef, adminPin: string) {
    const step: Step = 'deregisterClient';
    const client = await this.read(step, register, clientPath(register));
    if (!client || client.state === 'DEREGISTERED') return;
    assertEnv(step, register, client);
    await this.asAdmin(step, register, adminPin, clientPath(register), {
      state: 'DEREGISTERED',
    });
  }

  async disableUnit(register: TseRegisterRef, adminPin: string) {
    const step: Step = 'disableUnit';
    const tss = await this.read(step, register, tssPath(register));
    // A TSS that was never created, or only reserved, has nothing to end.
    if (!tss || tss.state === 'CREATED' || tss.state === 'DISABLED') return;
    assertEnv(step, register, tss);
    await this.asAdmin(step, register, adminPin, tssPath(register), {
      state: 'DISABLED',
    });
  }

  /** One change that needs the admin login; the answer must show the new state. */
  private async asAdmin(
    step: Step,
    register: TseRegisterRef,
    adminPin: string,
    path: string,
    body: Body,
  ): Promise<void> {
    try {
      await this.setupCall(
        register,
        'POST',
        `${tssPath(register)}/admin/auth`,
        { admin_pin: adminPin },
        step,
      );
      const answer = await this.setupCall(register, 'PATCH', path, body, step);
      if (answer.body?.state !== body.state) {
        throw new TseProviderError('unavailable', step);
      }
    } finally {
      await this.setupCall(
        register,
        'POST',
        `${tssPath(register)}/admin/logout`,
        {},
        step,
      ).catch(() => undefined);
    }
  }

  private assertRegistered(register: TseRegisterRef, client: Body | null) {
    assertEnv('setUp', register, client ?? {});
    if (client?.state !== 'REGISTERED') {
      throw new TseProviderError('rejected', 'setUp');
    }
  }

  private async changeTssState(register: TseRegisterRef, state: string) {
    const answer = await this.setupCall(register, 'PATCH', tssPath(register), {
      state,
    });
    if (answer.body?.state !== state) {
      throw new TseProviderError('unavailable', 'setUp');
    }
  }

  private admin(
    register: TseRegisterRef,
    method: 'PATCH' | 'POST',
    path: string,
    body: Body,
  ) {
    return this.setupCall(
      register,
      method,
      `${tssPath(register)}${path}`,
      body,
    );
  }

  private async setupCall(
    register: TseRegisterRef,
    method: Call['method'],
    path: string,
    body?: Body,
    step: Step = 'setUp',
  ) {
    return ok(
      step,
      await this.send(
        { step, register, method, path, body },
        TSE_SETUP_TIMEOUT_MS,
      ),
    );
  }

  /** A setup read: `null` when the provider does not know the resource yet. */
  private async read(
    step: Step,
    register: TseRegisterRef,
    path: string,
  ): Promise<Body | null> {
    const response = await this.send(
      { step, register, method: 'GET', path },
      TSE_SETUP_TIMEOUT_MS,
    );
    return response.status === 404 ? null : ok(step, response).body;
  }

  startTransaction(register: TseRegisterRef, transactionId: string) {
    return this.upsert('startTransaction', register, transactionId, 'ACTIVE');
  }

  finishTransaction(
    register: TseRegisterRef,
    transactionId: string,
    amounts: TseAmounts,
  ) {
    return this.upsert(
      'finishTransaction',
      register,
      transactionId,
      'FINISHED',
      receiptSchema(amounts),
    );
  }

  cancelTransaction(register: TseRegisterRef, transactionId: string) {
    return this.upsert(
      'cancelTransaction',
      register,
      transactionId,
      'CANCELLED',
      ABORTED_RECEIPT,
    );
  }

  /**
   * Revision 1 starts, revision 2 ends. After a lost answer, or when the provider says the
   * revision already exists, the transaction is read by its id before anything else.
   */
  private async upsert(
    step: Step,
    register: TseRegisterRef,
    id: string,
    state: Target,
    schema?: Body,
  ): Promise<TseTransaction> {
    try {
      const response = await this.send(
        {
          step,
          register,
          method: 'PUT',
          path: `${txPath(register, id)}?tx_revision=${state === 'ACTIVE' ? 1 : 2}`,
          body: { state, client_id: register.clientId, schema },
        },
        TSE_SIGNING_TIMEOUT_MS,
      );
      const answer = transaction(step, register, ok(step, response).body);
      if (answer.state !== state) {
        throw new TseProviderError('unavailable', step);
      }
      return answer;
    } catch (error) {
      const unclear =
        error instanceof TseProviderError &&
        (error.kind === 'unavailable' || error.status === 409);
      if (!unclear) throw error;
      const found = await this.readTransaction(register, id).catch(
        (readError: unknown) => {
          if ((readError as TseProviderError).kind === 'environment_mismatch') {
            throw readError;
          }
          return null;
        },
      );
      if (found?.state === state) return found;
      throw error;
    }
  }

  async readTransaction(
    register: TseRegisterRef,
    transactionId: string,
  ): Promise<TseTransaction | null> {
    const step: Step = 'readTransaction';
    const response = await this.send(
      {
        step,
        register,
        method: 'GET',
        path: txPath(register, transactionId),
      },
      TSE_SIGNING_TIMEOUT_MS,
    );
    if (
      response.status === 404 &&
      providerCode(response.body) === 'E_TX_NOT_FOUND'
    ) {
      return null;
    }
    return transaction(step, register, ok(step, response).body);
  }

  async requestExport(
    register: TseRegisterRef,
    exportId: string,
    period: TsePeriod = {},
  ): Promise<void> {
    const step: Step = 'requestExport';
    const query = new URLSearchParams();
    for (const [name, date] of [
      ['start_date', period.from],
      ['end_date', period.to],
    ] as const) {
      if (date) query.set(name, String(Math.floor(date.getTime() / 1000)));
    }
    const suffix = query.size ? `?${query.toString()}` : '';
    const response = await this.send(
      {
        step,
        register,
        method: 'PUT',
        path: `${exportPath(register, exportId)}${suffix}`,
        body: {},
      },
      TSE_SETUP_TIMEOUT_MS,
    );
    assertEnv(step, register, ok(step, response).body ?? {});
  }

  async fetchExport(
    register: TseRegisterRef,
    exportId: string,
  ): Promise<TseExport> {
    const step: Step = 'fetchExport';
    const path = exportPath(register, exportId);
    const response = await this.send(
      { step, register, method: 'GET', path },
      TSE_SETUP_TIMEOUT_MS,
    );
    const body = ok(step, response).body ?? {};
    assertEnv(step, register, body);
    const state = EXPORT_STATES.find((value) => value === body.state);
    if (!state) throw new TseProviderError('unavailable', step);
    return {
      id: exportId,
      state,
      exception: text(body.exception),
      file:
        state === 'COMPLETED' ? await this.exportFile(register, path) : null,
    };
  }

  private async exportFile(
    register: TseRegisterRef,
    path: string,
  ): Promise<Buffer> {
    const step: Step = 'fetchExport';
    let file: Buffer | undefined;
    ok(
      step,
      await this.withToken(step, register, TSE_SETUP_TIMEOUT_MS, async (t) => {
        const answer = await fiskalyHttpFile(
          this.fetchImpl,
          `${API}${path}/file`,
          t.accessToken,
          t.timeoutMs,
        );
        file = answer.file;
        return answer;
      }),
    );
    if (!file) throw new TseProviderError('unavailable', step);
    return file;
  }

  private send(call: Call, limitMs: number): Promise<FiskalyHttpResponse> {
    return this.withToken(
      call.step,
      call.register,
      limitMs,
      async ({ accessToken, timeoutMs }) => {
        const response = await fiskalyHttp(
          this.fetchImpl,
          `${API}${call.path}`,
          { method: call.method, accessToken, body: call.body },
          timeoutMs,
        );
        // A wrong PIN or PUK is not an expired token: repeating it would use up the attempts.
        return response.status === 401 &&
          call.path.includes('/admin') &&
          providerCode(response.body) !== 'E_UNAUTHORIZED'
          ? { ...response, status: 403 }
          : response;
      },
    );
  }

  /** `limitMs` covers the whole step, including a login on the way. */
  private async withToken(
    step: Step,
    register: TseRegisterRef,
    limitMs: number,
    request: (token: {
      accessToken: string;
      timeoutMs: number;
    }) => Promise<FiskalyHttpResponse>,
  ): Promise<FiskalyHttpResponse> {
    const credentials = await this.credentials(step, register);
    const deadline = Date.now() + limitMs;
    try {
      return await this.tokens[register.env].send(
        credentials,
        (accessToken) =>
          request({
            accessToken,
            timeoutMs: Math.max(1, deadline - Date.now()),
          }),
        deadline,
      );
    } catch (error) {
      if (error instanceof TseProviderError) throw error;
      // Transport or authentication failure; the cause is dropped on purpose.
      throw new TseProviderError('unavailable', step);
    }
  }

  private async credentials(
    step: Step,
    register: TseRegisterRef,
  ): Promise<FiskalyCredentials> {
    const switchedOn =
      this.env.FISKALY_SIGN_DE_ENABLED === 'true' &&
      (register.env === 'TEST' ||
        this.env.FISKALY_SIGN_DE_LIVE_ENABLED === 'true');
    const credentials = switchedOn
      ? await this.resolveCredentials(register)
      : null;
    if (!credentials) throw new TseProviderError('not_configured', step);
    return credentials;
  }
}
