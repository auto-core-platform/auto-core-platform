import type { Connect, Plugin } from 'vite'
import { customerDefaults } from './e2e-shell-api-defaults/customer.ts'
import { financeDefaults } from './e2e-shell-api-defaults/finance.ts'
import { hrDefaults } from './e2e-shell-api-defaults/hr.ts'
import { inventoryDefaults } from './e2e-shell-api-defaults/inventory.ts'
import { salesDefaults } from './e2e-shell-api-defaults/sales.ts'
import { shellDefaults } from './e2e-shell-api-defaults/shell.ts'
import { taskDefaults } from './e2e-shell-api-defaults/tasks.ts'
import { vehicleDefaults } from './e2e-shell-api-defaults/vehicle.ts'
import { workshopDefaults } from './e2e-shell-api-defaults/workshop.ts'

/**
 * GET endpoints that the app shell (sidebar, header) or the dashboard's fixed cards load, with their empty answer.
 *
 * UI specs have no backend: an unmocked call ends as 502 and fails every spec that asserts "no console or network
 * errors", also specs of unrelated pages. Pull requests run only part of the UI suite, so that shows up first in the
 * merge queue. When the shell gets a new background request, add it to the file of its domain in
 * `e2e-shell-api-defaults/` instead of mocking it in each spec: sorted by path, `:id` for an id in the path. This file
 * changes only for a new domain, so that parallel pull requests do not conflict here.
 * A `page.route` mock in a spec still wins, because the browser answers it before the request reaches this server.
 */
export const E2E_SHELL_API_DEFAULTS: Readonly<Record<string, unknown>> = {
  ...customerDefaults,
  ...financeDefaults,
  ...hrDefaults,
  ...inventoryDefaults,
  ...salesDefaults,
  ...shellDefaults,
  ...taskDefaults,
  ...vehicleDefaults,
  ...workshopDefaults,
}

/** `:id` in an entry stands for exactly one path segment that is not empty. */
function matches(entryPath: string, path: string): boolean {
  const segments = path.split('/')
  const expected = entryPath.split('/')
  return segments.length === expected.length && expected.every((part, i) => (part === ':id' ? segments[i] !== '' : part === segments[i]))
}

function defaultAnswer(path: string): { body: unknown } | null {
  const entry = Object.entries(E2E_SHELL_API_DEFAULTS).find(([entryPath]) => matches(entryPath, path))
  return entry ? { body: entry[1] } : null
}

/** True for a request that the web servers of the UI tests answer with a default, so a spec needs no mock for it. */
export function isShellApiDefault(method: string, path: string): boolean {
  return method === 'GET' && defaultAnswer(path) !== null
}

/** Serves {@link E2E_SHELL_API_DEFAULTS} from the dev and the preview server. Only playwright.config.ts enables it. */
export function e2eShellApiDefaultsPlugin(enabled: boolean): Plugin {
  const serveDefaults: Connect.NextHandleFunction = (req, res, next) => {
    const path = (req.url ?? '').split('?')[0]
    const answer = req.method === 'GET' ? defaultAnswer(path) : null
    if (!answer) {
      next()
      return
    }
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify(answer.body))
  }
  return {
    name: 'e2e-shell-api-defaults',
    // Both registered in the hook body, so they run before the /api proxy.
    configureServer(server) {
      if (enabled) server.middlewares.use(serveDefaults)
    },
    configurePreviewServer(server) {
      if (enabled) server.middlewares.use(serveDefaults)
    },
  }
}
