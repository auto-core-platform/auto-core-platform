/**
 * A stateful stand-in for the fiskaly management and SIGN AT APIs, for tests only (AUT-4498).
 * It keeps what was created, so a test can see that a repeated setup made no second object.
 */
type Body = Record<string, unknown>;

export type FakeCall = { method: string; path: string; body?: Body };

type FakeRegister = Body & { state: string };

export function createFakeFiskalyAt() {
  const calls: FakeCall[] = [];
  const organizations: Body[] = [];
  const signatureUnits = new Map<string, Body>();
  const registers = new Map<string, FakeRegister>();
  const receipts = new Map<string, Body[]>();
  const state = {
    /** The provider applies the change, but the answer never arrives. Cleared once used. */
    loseAnswerTo: null as null | {
      method: string;
      path: RegExp;
      /** Only the change to this state. */
      to?: string;
    },
    fonCheck: 'SUCCESS' as 'SUCCESS' | 'ERROR' | null,
    /** Switched off: the provider signs but closes no period. */
    createsCloses: true,
    /** The provider starts a new period this much later than UTC does. */
    periodLagMs: 0,
    /** Every SIGN AT call fails, like a provider that cannot be reached. */
    unreachable: false,
    /** Only signing and reading receipts fails; the register itself still answers. */
    signingDown: false,
    /** The provider signs with its substitute signature (`signed: false`). */
    substituteSignature: false,
    /** Refuses every receipt whose line text contains this, with a 400. */
    rejectLineText: null as string | null,
    /** Refuses the FinanzOnline user with a message that repeats what was sent. */
    rejectFinanzOnline: false,
    keys: 0,
  };

  /** The signed text of a receipt, as in the data log and the QR code. */
  const signedText = (type: string, number: number, gross: string) =>
    `_R1-AT1_FAKE_${number}_${new Date().toISOString().slice(0, 19)}_0,00_0,00_0,00_${gross}_0,00_counter_${type.replaceAll('_', '-')}_chain`;

  const addReceipt = (
    registerId: string,
    type: string,
    extra: Body = {},
    id = `${registerId}-${type}-${receipts.get(registerId)?.length ?? 0}`,
  ) => {
    const list = receipts.get(registerId) ?? [];
    const number = list.length + 1;
    list.push({
      _id: id,
      receipt_type: type,
      receipt_number: number,
      time_signature: Math.floor(Date.now() / 1000),
      qr_code_data: `${signedText(type, number, '0,00')}_signature`,
      fon_validations: [],
      ...extra,
    });
    receipts.set(registerId, list);
  };

  /** Like the provider: the first receipt of a new month or year closes the one before. */
  function closePreviousPeriod(registerId: string) {
    const last = receipts.get(registerId)?.at(-1);
    if (!last || !state.createsCloses) return;
    const before = new Date(
      Number(last.time_signature) * 1000 - state.periodLagMs,
    );
    const now = new Date(Date.now() - state.periodLagMs);
    if (now.getUTCFullYear() > before.getUTCFullYear()) {
      addReceipt(registerId, 'YEARLY_CLOSE');
    } else if (now.getUTCMonth() > before.getUTCMonth()) {
      addReceipt(registerId, 'MONTHLY_CLOSE');
    }
  }

  function signRoute(registerId: string, id: string, body: Body) {
    const list = receipts.get(registerId) ?? [];
    const found = list.find((receipt) => receipt._id === id);
    if (found) return [200, found];
    closePreviousPeriod(registerId);
    const rejected = state.rejectLineText;
    if (rejected && JSON.stringify(body).includes(rejected)) {
      return [400, { message: 'rejected' }];
    }
    const signed = !state.substituteSignature;
    addReceipt(
      registerId,
      String(body.receipt_type),
      {
        ...body,
        signed,
        _env: 'TEST',
        cash_register_serial_number: registers.get(registerId)?.serial_number,
      },
      id,
    );
    return [200, receipts.get(registerId)!.at(-1)!];
  }

  /** The check is read at the time of the request, like a result that arrives later. */
  const withCheck = (receipt: Body) => ({
    ...receipt,
    fon_validations: state.fonCheck
      ? [{ validation_result: state.fonCheck }]
      : [],
  });

  function registerRoute(method: string, id: string, body?: Body) {
    const register = registers.get(id);
    if (method === 'GET') {
      return register ? [200, register] : [404, { message: 'not found' }];
    }
    if (method === 'PUT') {
      const created = register ?? {
        _id: id,
        _env: 'TEST',
        state: 'CREATED',
        serial_number: `FAKE-${registers.size + 1}`,
        ...body,
      };
      registers.set(id, created);
      return [200, created];
    }
    if (!register) return [404, { message: 'not found' }];
    register.state = body!.state as string;
    if (register.state === 'INITIALIZED') addReceipt(id, 'INITIALIZATION');
    if (register.state === 'DECOMMISSIONED') addReceipt(id, 'DECOMMISSION');
    return [200, register];
  }

  function unitRoute(method: string, id: string, body?: Body) {
    const unit = signatureUnits.get(id);
    if (method === 'GET') {
      return unit ? [200, unit] : [404, { message: 'not found' }];
    }
    if (method === 'PUT') {
      signatureUnits.set(id, { _id: id, state: 'CREATED', ...body });
    } else {
      unit!.state = body!.state;
    }
    return [200, signatureUnits.get(id)!];
  }

  function organizationRoute(
    method: string,
    url: URL,
    body?: Body,
  ): [number, Body] {
    if (method === 'GET') {
      const offset = Number(url.searchParams.get('offset'));
      const limit = Number(url.searchParams.get('limit'));
      return [200, { data: organizations.slice(offset, offset + limit) }];
    }
    const organization = { _id: `org-${organizations.length + 1}`, ...body };
    organizations.push(organization);
    return [200, organization];
  }

  function keyRoute(body?: Body): [number, Body] {
    // The provider's rule for key names.
    if (!/^[a-z0-9-]{3,30}$/.test(body!.name as string)) {
      return [400, { message: 'invalid name' }];
    }
    state.keys += 1;
    return [
      200,
      { key: `fake-key-${state.keys}`, secret: `fake-secret-${state.keys}` },
    ];
  }

  function receiptList(registerId: string, url: URL): [number, Body] {
    const type = url.searchParams.get('receipt_types');
    const offset = Number(url.searchParams.get('offset') ?? 0);
    const list = (receipts.get(registerId) ?? []).filter(
      (receipt) => !type || receipt.receipt_type === type,
    );
    return [200, { data: list.slice(offset, offset + 100).map(withCheck) }];
  }

  function dataLog(registerId: string, url: URL): [number, Body] {
    const from = Number(url.searchParams.get('start_time_signature') ?? 0);
    const to = Number(url.searchParams.get('end_time_signature') ?? Infinity);
    const compact = (receipts.get(registerId) ?? [])
      .filter((receipt) => {
        const time = Number(receipt.time_signature);
        return time >= from && time <= to;
      })
      .map((receipt) => {
        const qr = receipt.qr_code_data as string;
        const payload = qr.slice(0, qr.lastIndexOf('_'));
        return `header.${Buffer.from(payload).toString('base64url')}.signature`;
      });
    return [200, { 'Belege-Gruppe': [{ 'Belege-kompakt': compact }] }];
  }

  function registerChildRoute(
    id: string,
    child: string,
    url: URL,
    receiptId?: string,
    body?: Body,
  ): [number, Body] {
    if (child === 'export') return dataLog(id, url);
    if (!receiptId) return receiptList(id, url);
    if (body) return signRoute(id, receiptId, body) as [number, Body];
    const found = receipts
      .get(id)
      ?.find((receipt) => receipt._id === receiptId);
    return found ? [200, withCheck(found)] : [404, { message: 'not found' }];
  }

  /** Calls that do not reach the provider at all. */
  function isDown(url: URL): boolean {
    const { pathname } = url;
    return (
      (state.unreachable && pathname.includes('/cash-register/')) ||
      (state.signingDown && pathname.includes('/receipt/'))
    );
  }

  /** Whether this call's answer never arrives. */
  function answerIsLost(method: string, url: URL, body?: Body): boolean {
    if (isDown(url)) return true;
    const lose = state.loseAnswerTo;
    if (
      !lose ||
      lose.method !== method ||
      !lose.path.test(url.pathname) ||
      (lose.to && lose.to !== body?.state)
    ) {
      return false;
    }
    state.loseAnswerTo = null;
    return true;
  }

  function route(method: string, url: URL, body?: Body): [number, Body] {
    const path = url.pathname.replace(/^\/api\/v[01]/, '');
    const [, root, id, child, receiptId] = path.split('/');
    if (root === 'auth') {
      return [200, { access_token: 'fake-access-token' }];
    }
    if (root === 'organizations') {
      return child === 'api-keys'
        ? keyRoute(body)
        : organizationRoute(method, url, body);
    }
    if (root === 'fon') {
      return state.rejectFinanzOnline
        ? [400, { message: `Login failed for ${JSON.stringify(body)}` }]
        : [200, {}];
    }
    if (root === 'signature-creation-unit') {
      return unitRoute(method, id, body) as [number, Body];
    }
    if (child) {
      return registerChildRoute(
        id,
        child,
        url,
        receiptId,
        method === 'GET' ? undefined : body,
      );
    }
    return registerRoute(method, id, body) as [number, Body];
  }

  const fetchImpl = ((input: string, init: RequestInit) => {
    const url = new URL(input);
    const method = init.method!;
    const body = init.body
      ? (JSON.parse(init.body as string) as Body)
      : undefined;
    calls.push({ method, path: url.pathname, body });
    const [status, answer] = isDown(url) ? [0, {}] : route(method, url, body);
    if (answerIsLost(method, url, body)) {
      return Promise.reject(new TypeError('fetch failed'));
    }
    return Promise.resolve(new Response(JSON.stringify(answer), { status }));
  }) as typeof fetch;

  const env: NodeJS.ProcessEnv = {
    FISKALY_MANAGEMENT_CREDENTIALS_JSON: JSON.stringify({
      apiKey: 'management-key',
      apiSecret: 'management-secret',
      organizationId: 'management-org',
    }),
  };

  return {
    calls,
    organizations,
    signatureUnits,
    registers,
    receipts,
    state,
    fetchImpl,
    env,
  };
}
