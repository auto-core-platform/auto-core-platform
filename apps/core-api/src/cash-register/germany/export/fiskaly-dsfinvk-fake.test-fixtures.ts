/** `fetch` that answers like the fiskaly DSFinV-K API (contract 1.27) with synthetic answers. */
type Row = Record<string, unknown>;

function answer(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status });
}

export function createFakeDsfinvk() {
  const registers = new Map<string, Row>();
  const closings = new Map<string, Row>();
  const exportsById = new Map<string, Row>();
  const calls: string[] = [];
  const state = {
    env: 'TEST',
    down: false,
    /** The next closings end in ERROR with this provider message. */
    closingError: null as string | null,
    /** Every PUT of a closing is refused with this message. */
    refuse: null as string | null,
  };

  function closing(id: string, method: string, body: Row): Response {
    if (method === 'PUT') {
      if (state.refuse) return answer(400, { message: state.refuse });
      const empty = ((body.transactions ?? []) as Row[]).findIndex(
        ({ head }) =>
          (head as { references?: unknown[] }).references?.length === 0,
      );
      if (empty >= 0) {
        return answer(400, {
          message: `body/transactions/${empty}/head/references must NOT have fewer than 1 items`,
        });
      }
      closings.set(id, {
        body,
        state: state.closingError ? 'ERROR' : 'PENDING',
        error: { message: state.closingError },
      });
      return answer(200, { state: 'PENDING' });
    }
    const found = closings.get(id);
    return found ? answer(200, found) : answer(404, {});
  }

  function exported(id: string, method: string, body: Row): Response {
    if (method === 'PUT') {
      exportsById.set(id, { state: 'PENDING', request: body });
      return answer(200, exportsById.get(id));
    }
    const found = exportsById.get(id);
    return found ? answer(200, found) : answer(404, {});
  }

  const fetchImpl = ((input: string, init: RequestInit) => {
    const { pathname } = new URL(input);
    const path = pathname.replace('/api/v1', '');
    const method = init.method!;
    if (state.down) {
      return Promise.reject(new DOMException('down', 'TimeoutError'));
    }
    const body = init.body ? (JSON.parse(init.body as string) as Row) : {};
    if (path === '/auth') {
      return Promise.resolve(
        answer(200, {
          access_token: 'fake-dsfinvk-token',
          access_token_claims: { env: state.env },
          access_token_expires_in: 3600,
        }),
      );
    }
    calls.push(`${method} ${path}`);
    const [, resource, id, sub] = path.split('/');
    if (resource === 'cash_registers') {
      if (method === 'PUT') registers.set(id, body);
      return Promise.resolve(
        registers.has(id) ? answer(200, registers.get(id)) : answer(404, {}),
      );
    }
    if (resource === 'cash_point_closings') {
      return Promise.resolve(closing(id, method, body));
    }
    if (sub === 'download') {
      return Promise.resolve(new Response('PK-synthetic-dsfinvk'));
    }
    return Promise.resolve(exported(id, method, body));
  }) as typeof fetch;

  return {
    fetchImpl,
    state,
    registers,
    closings,
    exportJobs: exportsById,
    calls,
    /** The provider has checked every closing it holds. */
    completeClosings() {
      for (const row of closings.values()) {
        if (row.state === 'PENDING') row.state = 'COMPLETED';
      }
    },
    completeExports() {
      for (const row of exportsById.values()) row.state = 'COMPLETED';
    },
  };
}
