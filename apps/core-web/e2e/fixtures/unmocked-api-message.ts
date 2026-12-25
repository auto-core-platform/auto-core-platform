const SCOPE_CONTEXT = 'POST /api/auth/scope-context'

/** The error of a test with unmocked requests (`GET /api/x`). The first line names them all, the rest says how to fix each kind. */
export function describeUnmockedApi(requests: string[], withQuery: ReadonlySet<string>): string {
  const others = requests.filter((request) => request !== SCOPE_CONTEXT)
  const lines = [
    `No mock for ${requests.map((request) => (withQuery.has(request) ? `${request}?...` : request)).join(', ')}`,
    '',
    'The UI tests have no backend: the web server answers these requests with 502 at some point, and the test becomes flaky.',
    'Mock them before page.goto():',
  ]
  if (others.length < requests.length) {
    lines.push(`- ${SCOPE_CONTEXT}: await mockScopeContextHandshake(page), from e2e/utils/scope-context-handshake.ts`)
  }
  if (others.length > 0) {
    lines.push(
      `- await page.route(AutoCorePage.apiRouteMatcher('${others[0].split(' ')[1]}'), (route) => route.fulfill({ json: ... }))`,
      "  AutoCorePage is in e2e/pom/AutoCorePage.ts. The matcher also accepts a query, a plain '**/api/x' does not.",
      '- A mock that ignores a method or path must call route.fallback() or answer it, not route.continue().',
    )
  }
  if (others.some((request) => request.startsWith('GET '))) {
    lines.push('- A GET that the app shell sends on every page: add its empty answer to the file of its domain in vite-plugins/e2e-shell-api-defaults/.')
  }
  lines.push(`Only if the test is about the missing backend: test.use({ allowUnmockedApi: ['${requests[0]}'] })`)
  return lines.join('\n')
}
