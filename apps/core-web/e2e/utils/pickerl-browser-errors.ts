import type { Page } from '@playwright/test'

const PICKERL_FLOW_API = /\/api\/(vehicles|workshop\/orders)\//

/** Console errors, page errors and failed vehicle/order API responses of a Pickerl dialog flow. */
export function collectPickerlBrowserErrors(page: Page) {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
      errors.push(`console: ${message.text()}`)
    }
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 400 && PICKERL_FLOW_API.test(response.url())) {
      errors.push(`http ${response.status()}: ${response.url()}`)
    }
  })
  return errors
}
