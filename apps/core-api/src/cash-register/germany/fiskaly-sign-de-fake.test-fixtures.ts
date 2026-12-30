/**
 * `fetch` that answers like fiskaly SIGN DE V2 (contract 2.2.3) with recorded, synthetic
 * answers, so specs drive the real HTTP adapter without opening a socket.
 */
export type SignDeCall = {
  method: string;
  path: string;
  authorization?: string;
  body?: Record<string, unknown>;
};

type Row = Record<string, unknown>;

/** Values that must never show up in an error or a result. */
export const SIGN_DE_SECRETS = {
  apiKey: 'fake-api-key-7c1f',
  apiSecret: 'fake-api-secret-93ab',
  adminPin: 'fake-pin-481516',
  adminPuk: 'fake-puk-2342108',
  accessToken: 'fake-access-token',
  refreshToken: 'fake-refresh-token',
};

const START = 1_800_000_000;

function answer(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status });
}

/** A fiskaly error answer. Its names are the provider's, not ACP error codes. */
function refusal(status: number, name: string, message?: string): Response {
  return answer(status, { status_code: status, code: name, message });
}

export function createFakeSignDe() {
  const calls: SignDeCall[] = [];
  const tss = new Map<string, Row>();
  const clients = new Map<string, Row>();
  const transactions = new Map<string, Row>();
  const exportJobs = new Map<string, Row>();
  const state = {
    /** `_env` of every resource and of the token claims. */
    env: 'TEST',
    claimsEnv: undefined as string | undefined,
    tokenLifetime: 3600,
    /** The next matching request is executed, but no answer arrives. */
    loseAnswerTo: null as { method: string; path: RegExp } | null,
    /** The next matching request is answered with this instead of being executed. */
    refuse: null as {
      method: string;
      path: RegExp;
      status: number;
      body: Row;
    } | null,
    signatureCounter: 0,
    logins: 0,
    /** The PIN that ACP chose; before that the synthetic PIN counts. */
    adminPin: undefined as string | undefined,
  };

  const resource = (type: string, id: string, extra: Row): Row => ({
    _type: type,
    _id: id,
    _env: state.env,
    _version: '2.2.3',
    ...extra,
  });

  function upsertTransaction(
    tssId: string,
    id: string,
    revision: number,
    body: Row,
  ): Response {
    // The real answer to a PUT carries the counter as a number, a GET as text.
    const putAnswer = (row: Row) => {
      const signature = row.signature as Row;
      return answer(200, {
        ...row,
        signature: { ...signature, counter: Number(signature.counter) },
      });
    };
    const known = transactions.get(id);
    // The same revision again changes nothing: the stored answer is returned.
    if (known && known.revision === revision) return putAnswer(known);
    if (revision !== ((known?.revision as number | undefined) ?? 0) + 1) {
      return refusal(409, 'E_TX_UPSERT');
    }
    // Seen in the real test environment: also a cancelled transaction needs a process type.
    if (body.state !== 'ACTIVE' && !body.schema) {
      return refusal(409, 'E_TX_NO_TYPE_DEFINED');
    }
    state.signatureCounter += 1;
    const stored = resource('TRANSACTION', id, {
      number: 1,
      revision,
      latest_revision: revision,
      state: body.state,
      client_id: body.client_id,
      tss_id: tssId,
      time_start: START,
      ...(revision === 2 ? { time_end: START + 30 } : {}),
      client_serial_number: 'ACP-synthetic',
      tss_serial_number: 'synthetic-tss-serial',
      signature: {
        value: `synthetic-signature-${state.signatureCounter}`,
        algorithm: 'ecdsa-plain-SHA256',
        counter: String(state.signatureCounter),
        public_key: 'synthetic-public-key',
      },
      log: {
        operation: revision === 1 ? 'Start' : 'Finish',
        timestamp: START,
        timestamp_format: 'unixTime',
      },
      ...(body.state === 'FINISHED' ? { qr_code_data: 'V0;synthetic' } : {}),
    });
    transactions.set(id, stored);
    return putAnswer(stored);
  }

  const notFound = (name: string) => refusal(404, name);
  const found = (row: Row | undefined, name: string) =>
    row ? answer(200, row) : notFound(name);

  function tssRoute(method: string, tssId: string, body: Row): Response {
    const unit = tss.get(tssId);
    if (method === 'PUT') {
      // While CREATED the request can be repeated and shows the PUK again.
      if (unit && unit.state !== 'CREATED') {
        return refusal(409, 'E_TSS_CONFLICT');
      }
      const created = resource('TSS', tssId, {
        state: 'CREATED',
        serial_number: 'synthetic-tss-serial',
        bsi_certification_id: 'BSI-K-TR-0000-SYNTHETIC',
      });
      tss.set(tssId, created);
      return answer(200, { ...created, admin_puk: SIGN_DE_SECRETS.adminPuk });
    }
    if (unit && method === 'PATCH') unit.state = body.state;
    return found(unit, 'E_TSS_NOT_FOUND');
  }

  /** The PIN change, the admin login and the logout. */
  function adminRoute(
    method: string,
    action: string,
    body: Row,
    hasBody: boolean,
  ): Response {
    if (!hasBody) return refusal(400, 'E_FAILED_SCHEMA_VALIDATION');
    const wrong =
      (method === 'PATCH' && body.admin_puk !== SIGN_DE_SECRETS.adminPuk) ||
      (action === 'auth' &&
        body.admin_pin !== (state.adminPin ?? SIGN_DE_SECRETS.adminPin));
    // Only a PIN in the form ACP chooses replaces the synthetic one.
    const chosen = String(body.new_admin_pin);
    if (!wrong && /^\d{10}$/.test(chosen)) state.adminPin = chosen;
    return wrong
      ? refusal(
          401,
          'E_ADMIN_LOGIN_FAILED',
          `wrong value ${JSON.stringify(body)}`,
        )
      : answer(200, {});
  }

  function clientRoute(
    method: string,
    tssId: string,
    id: string,
    body: Row,
  ): Response {
    const existing = clients.get(id);
    if (method === 'PATCH' && existing) existing.state = body.state;
    if (method === 'PUT') {
      const client = resource('CLIENT', id, {
        serial_number: body.serial_number,
        state: 'REGISTERED',
        tss_id: tssId,
      });
      clients.set(id, client);
    }
    return found(clients.get(id), 'E_CLIENT_NOT_FOUND');
  }

  function exportRoute(method: string, id: string, tail?: string): Response {
    if (tail === 'file') {
      return new Response(new Uint8Array([0x54, 0x41, 0x52]), { status: 200 });
    }
    if (method === 'PUT') {
      exportJobs.set(
        id,
        exportJobs.get(id) ?? resource('EXPORT', id, { state: 'PENDING' }),
      );
    }
    return found(exportJobs.get(id), 'E_EXPORT_NOT_FOUND');
  }

  function route(
    method: string,
    path: string,
    query: URLSearchParams,
    body: Row,
    hasBody: boolean,
  ): Response {
    const [, tssId, kind, id, tail] =
      /^\/tss\/([^/]+)(?:\/([^/]+))?(?:\/([^/]+))?(?:\/([^/]+))?$/.exec(path) ??
      [];
    if (kind === 'admin') return adminRoute(method, id, body, hasBody);
    if (kind === 'client') return clientRoute(method, tssId, id, body);
    if (kind === 'export') return exportRoute(method, id, tail);
    if (kind !== 'tx') return tssRoute(method, tssId, body);
    return method === 'PUT'
      ? upsertTransaction(tssId, id, Number(query.get('tx_revision')), body)
      : found(transactions.get(id), 'E_TX_NOT_FOUND');
  }

  const fetchImpl = ((input: string, init: RequestInit) => {
    const url = new URL(input);
    const path = url.pathname.replace('/api/v2', '');
    const call: SignDeCall = {
      method: init.method!,
      path: `${path}${url.search}`,
      authorization: (init.headers as Record<string, string>).Authorization,
      body: init.body ? (JSON.parse(init.body as string) as Row) : undefined,
    };
    calls.push(call);
    if (path === '/auth') {
      state.logins += 1;
      return Promise.resolve(
        answer(200, {
          access_token: `${SIGN_DE_SECRETS.accessToken}-${state.logins}`,
          refresh_token: SIGN_DE_SECRETS.refreshToken,
          access_token_expires_in: state.tokenLifetime,
          access_token_claims: { env: state.claimsEnv ?? state.env },
        }),
      );
    }
    const matches = (rule: { method: string; path: RegExp } | null) =>
      rule?.method === call.method && rule.path.test(path);
    if (matches(state.refuse)) {
      const { status, body } = state.refuse!;
      state.refuse = null;
      return Promise.resolve(answer(status, body));
    }
    const response = route(
      call.method,
      path,
      url.searchParams,
      call.body ?? {},
      call.body !== undefined,
    );
    if (matches(state.loseAnswerTo)) {
      state.loseAnswerTo = null;
      return Promise.reject(new DOMException('lost', 'TimeoutError'));
    }
    return Promise.resolve(response);
  }) as unknown as typeof fetch;

  return {
    fetchImpl,
    calls,
    state,
    tss,
    clients,
    transactions,
    /** Calls without the logins, as `METHOD /path`. */
    requests: () =>
      calls
        .filter((call) => call.path !== '/auth')
        .map((call) => `${call.method} ${call.path}`),
    completeExport: (id: string) => {
      exportJobs.get(id)!.state = 'COMPLETED';
    },
  };
}
