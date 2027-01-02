// @vitest-environment node
import { EventEmitter } from 'node:events'
import type { Page, Request } from '@playwright/test'
import { expect, it, vi } from 'vitest'
import { cancelledByNavigation } from '../e2e/utils/cancelled-by-navigation'

const NEW_PAGE = 'http://localhost/new'
const mainFrame = { url: () => NEW_PAGE }
const request = (errorText: string, isNavigation = false) =>
  ({ url: () => NEW_PAGE, isNavigationRequest: () => isNavigation, frame: () => mainFrame, failure: () => ({ errorText }) }) as unknown as Request

function open() {
  const page = Object.assign(new EventEmitter(), { mainFrame: () => mainFrame })
  const isCancelled = cancelledByNavigation(page as unknown as Page)
  const send = (errorText: string, isNavigation = false) => {
    const sent = request(errorText, isNavigation)
    page.emit('request', sent)
    return sent
  }
  /** The new document replaces the old one (also emitted for a frame inside the page). */
  const commit = (frame: object = mainFrame) => page.emit('framenavigated', frame)
  const fail = (failed: Request) => page.emit('requestfailed', failed)
  return { isCancelled, send, commit, fail }
}

it('skips only what an older document still loaded when the page was left', () => {
  const { isCancelled, send, commit } = open()
  send('', true)
  commit()
  const chunk = send('net::ERR_ABORTED')
  const refused = send('net::ERR_CONNECTION_REFUSED')
  expect(isCancelled(chunk)).toBe(false)

  send('', true)
  expect(isCancelled(chunk)).toBe(true)
  expect(isCancelled(refused)).toBe(false)
  commit()
  expect(isCancelled(send('net::ERR_ABORTED'))).toBe(false)
})

it('skips what the old document sends while the new one is still on its way (AUT-4957)', () => {
  const { isCancelled, send, commit } = open()
  send('', true)
  commit()
  send('', true)
  const late = send('net::ERR_ABORTED')
  const refused = send('net::ERR_CONNECTION_REFUSED')
  commit({})
  const later = send('net::ERR_ABORTED')
  expect([late, refused, later].map(isCancelled)).toEqual([true, false, true])

  commit()
  expect(isCancelled(late)).toBe(true)
  expect(isCancelled(send('net::ERR_ABORTED'))).toBe(false)
})

it('skips what the old document sends after it only changed its own address (AUT-4957)', () => {
  const { isCancelled, send, commit } = open()
  send('', true)
  const address = vi.spyOn(mainFrame, 'url').mockReturnValue('http://localhost/old?tab=2')
  commit()
  expect(isCancelled(send('net::ERR_ABORTED'))).toBe(true)
  address.mockReturnValue(`${NEW_PAGE}#part`)
  commit()
  expect(isCancelled(send('net::ERR_ABORTED'))).toBe(false)
  address.mockRestore()
})

it('counts requests again when the page stays because the navigation failed', () => {
  const { isCancelled, send, commit, fail } = open()
  send('', true)
  commit()
  const navigation = send('net::ERR_ABORTED', true)
  fail(navigation)
  expect(isCancelled(navigation)).toBe(false)
  expect(isCancelled(send('net::ERR_ABORTED'))).toBe(false)
})

it('skips a request sent before the tracker started, once the page was left', () => {
  const { isCancelled, send } = open()
  const early = request('net::ERR_ABORTED')
  expect(isCancelled(early)).toBe(false)
  send('', true)
  expect(isCancelled(early)).toBe(true)
})
