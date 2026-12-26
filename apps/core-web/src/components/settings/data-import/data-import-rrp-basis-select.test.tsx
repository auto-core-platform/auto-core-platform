import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import deSettings from '../../../../../../locales/de/settings.json'
import { RrpBasisSelect } from './data-import-rrp-basis-select'
import { DEFAULT_IMPORT_OPTIONS, isDryRunStale } from './import-wizard-logic'

const copy = deSettings.dataImport.mapping.options

describe('RrpBasisSelect (AUT-3495)', () => {
  afterEach(cleanup)

  it('reads the UVP as gross by default', () => {
    render(<RrpBasisSelect id="rrp" isNet={false} onChange={vi.fn()} />)
    expect(screen.getByRole('combobox', { name: copy.rrpBasis })).toHaveTextContent(copy.rrpGross)
    expect(DEFAULT_IMPORT_OPTIONS.rrp_is_net).toBe(false)
  })

  it('reports the choice of a net UVP', () => {
    const onChange = vi.fn()
    render(<RrpBasisSelect id="rrp" isNet={false} onChange={onChange} />)
    fireEvent.keyDown(screen.getByRole('combobox', { name: copy.rrpBasis }), { key: 'ArrowDown' })
    fireEvent.click(screen.getByRole('option', { name: copy.rrpNet }))
    expect(onChange).toHaveBeenCalledWith(true)
  })

  it('asks for a new test run when the choice changed', () => {
    const dryRunJob = { file_sha256: 'a', mapping: {}, options: {} }
    const stale = (rrp_is_net: boolean) =>
      isDryRunStale({
        dryRunJob: dryRunJob as never,
        mapping: {},
        options: { ...DEFAULT_IMPORT_OPTIONS, rrp_is_net },
        fileFingerprint: 'a',
      })
    expect([stale(false), stale(true)]).toEqual([false, true])
  })
})
