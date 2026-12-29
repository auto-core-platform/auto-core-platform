import type { Page } from '@playwright/test'
import { salesDefaults } from '../../vite-plugins/e2e-shell-api-defaults/sales'
import { erasureStatus } from './erasure-status-data'

type Defaults = { page: RegExp; answers: Array<[RegExp, unknown]> }

const empty = { data: [] }

/**
 * Side sections that a detail page loads next to its record, with their empty answer. Unmocked they answer 502: the
 * section retries, then an error card pushes the page down while the test is measuring, hovering or clicking.
 */
const DETAIL_PAGES: Defaults[] = [
  {
    page: /^\/workshop\/orders\/[^/?]+/,
    answers: [
      [/\/api\/workshop\/orders\/[^/?]+\/(estimates|communications|mechanic-findings|warranty-approvals)(\?.*)?$/, empty],
      [/\/api\/workshop-orders\/inspection-device-sources(\?.*)?$/, empty],
      [/\/api\/workshop-orders\/[^/?]+\/(measurements|tyre-measurements|tyre-measurements\/media)(\?.*)?$/, empty],
      [/\/api\/vehicles\/[^/?]+\/(notices|inspection-records)(\?.*)?$/, empty],
      [/\/api\/tyre-sets\/by-vehicle\/[^/?]+(\?.*)?$/, []],
      [/\/api\/(finance\/settings|settings\/catalog-providers)(\?.*)?$/, empty],
      [/\/api\/workshop\/resources(\?.*)?$/, { mechanics: [], bays: [] }],
      [/\/api\/workshop\/orders\/[^/?]+\/part-supply$/, { lines: [] }],
      [/\/api\/workshop\/orders\/[^/?]+\/party-change$/, { available: false, block: null, vehicleBlocked: false }],
    ],
  },
  {
    page: /^\/vehicle-stock\/[^/?]+/,
    answers: [[/\/api\/vehicle-stock\/[^/?]+\/test-drives$/, empty]],
  },
  {
    page: /^\/sales-orders\/[^/?]+/,
    answers: [
      [/\/api\/sales-orders\/[^/?]+\/part-supply$/, { lines: [] }],
      // AUT-4731: no payment way, so "Kassieren" is not offered.
      [/\/api\/sales-orders\/[^/?]+\/checkout$/, salesDefaults['/api/sales-orders/:id/checkout']],
    ],
  },
  {
    page: /^\/customers\/[^/?]+/,
    answers: [
      [/\/api\/customers\/[^/?]+\/(activity|notes)(\?.*)?$/, { data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } }],
      [/\/api\/finance\/legacy-open-items\/customers\/[^/?]+\/summary(\?.*)?$/, { count: 0, overdue_count: 0, net_open_amount: '0.00', currency: 'EUR' }],
      [/\/api\/finance\/receivables\/summary(\?.*)?$/, {}],
      [/\/api\/legacy-documents(\?.*)?$/, { data: [], next_cursor: null }],
      [/\/api\/customers\/[^/?]+\/erasure-status$/, erasureStatus('')],
      [/\/api\/tyre-sets\/by-customer\/[^/?]+(\?.*)?$/, []],
    ],
  },
]

/** Context routes rank below page routes, so every mock of a spec still wins, also a deliberate error. */
export async function mockDetailPageSections(page: Page, path: string) {
  for (const { answers } of DETAIL_PAGES.filter((entry) => entry.page.test(path))) {
    for (const [matcher, body] of answers) {
      await page.context().route(matcher, (route) => (route.request().method() === 'GET' ? route.fulfill({ json: body }) : route.fallback()))
    }
  }
}
