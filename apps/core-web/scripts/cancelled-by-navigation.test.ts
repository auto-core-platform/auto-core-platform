// @vitest-environment node
import { EventEmitter } from 'node:events'
import type { Page, Request } from '@playwright/test'
import { expect, it } from 'vitest'
import { cancelledByNavigation } from '../e2e/utils/cancelled-by-navigation'

const mainFrame = {}
const request = (errorText: string, isNavigation = false) =>
  ({ isNavigationRequest: () => isNavigation, frame: () => mainFrame, failure: () => ({ errorText }) }) as unknown as Request

function open() {
  const page = Object.assign(new EventEmitter(), { mainFrame: () => mainFrame })
  const isCancelled = cancelledByNavigation(page as unknown as Page)
  const send = (errorText: string, isNavigation = false) => {
    const sent = request(errorText, isNavigation)
    page.emit('request', sent)
    return sent
  }
  return { isCancelled, send }
}

it('skips only what an older document still loaded when the page was left', () => {
  const { isCancelled, send } = open()
  send('', true)
  const chunk = send('net::ERR_ABORTED')
  const refused = send('net::ERR_CONNECTION_REFUSED')
  expect(isCancelled(chunk)).toBe(false)

  send('', true)
  expect(isCancelled(chunk)).toBe(true)
  expect(isCancelled(refused)).toBe(false)
  expect(isCancelled(send('net::ERR_ABORTED'))).toBe(false)
})

it('skips a request sent before the tracker started, once the page was left', () => {
  const { isCancelled, send } = open()
  const early = request('net::ERR_ABORTED')
  expect(isCancelled(early)).toBe(false)
  send('', true)
  expect(isCancelled(early)).toBe(true)
})
