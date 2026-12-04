// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'

import { getPaletteDataTableRowId, noteDataTableRowFromElement } from './shortcut-guard'

describe('getPaletteDataTableRowId', () => {
  afterEach(() => {
    document.body.innerHTML = ''
    window.history.replaceState({}, '', '/')
  })

  it.each(['/hr/leave', '/vehicle-stock'])(
    'does not reuse a row noted on %s when Cmd+K opens on /customers',
    (pathname) => {
      window.history.pushState({}, '', pathname)
      document.body.innerHTML = '<table><tr data-table-row="true" data-row-id="row-1" tabindex="0"></tr></table>'
      const row = document.querySelector('tr')
      noteDataTableRowFromElement(row)
      document.body.innerHTML = ''

      expect(getPaletteDataTableRowId('/customers')).toBeNull()
      expect(getPaletteDataTableRowId(pathname)).toBe('row-1')
    },
  )
})
