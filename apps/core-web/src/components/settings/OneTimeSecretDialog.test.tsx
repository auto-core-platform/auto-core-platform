import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import deSettings from '../../../../../locales/de/settings.json'
import { registerGermanUiForTests } from '@/test/german-ui'

import { OneTimeSecretDialog, OneTimeSecretField } from './OneTimeSecretDialog'

registerGermanUiForTests()
afterEach(cleanup)

const T = deSettings.oneTimeSecret

function setup(copyResult = true) {
  const onClose = vi.fn()
  const onCopy = vi.fn().mockResolvedValue(copyResult)
  render(
    <OneTimeSecretDialog open title='Neues Secret' onClose={onClose}>
      <OneTimeSecretField id='s' label='Secret' copyLabel='Kopieren' value='abc' onCopy={onCopy} />
    </OneTimeSecretDialog>,
  )
  return { onClose, onCopy }
}

describe('OneTimeSecretDialog', () => {
  it('shows the one-time hint and closes via the done button', async () => {
    const { onClose } = setup()
    expect((await screen.findByText(T.onlyOnce)).textContent).toBe(T.onlyOnce)
    fireEvent.click(screen.getByRole('button', { name: T.done }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('asks before closing on Escape when nothing was copied', async () => {
    const { onClose } = setup()
    await screen.findByText(T.onlyOnce)
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect((await screen.findByRole('alertdialog', { name: T.confirm.title })).textContent).toContain(T.confirm.body)
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: T.confirm.back }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(onClose).not.toHaveBeenCalled()
  })

  it('closes after the discard confirmation', async () => {
    const { onClose } = setup()
    await screen.findByText(T.onlyOnce)
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    fireEvent.click(await screen.findByRole('button', { name: T.confirm.discard }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closes on Escape without asking after a successful copy', async () => {
    const { onClose, onCopy } = setup()
    fireEvent.click(await screen.findByRole('button', { name: 'Kopieren' }))
    await waitFor(() => expect(onCopy).toHaveBeenCalledWith('abc'))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy())
    // The copy resolves asynchronously; let its promise chain settle before pressing Escape once.
    await act(async () => { await Promise.resolve() })
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('still asks when the copy failed', async () => {
    const { onClose, onCopy } = setup(false)
    fireEvent.click(await screen.findByRole('button', { name: 'Kopieren' }))
    await waitFor(() => expect(onCopy).toHaveBeenCalledWith('abc'))
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect((await screen.findByRole('alertdialog', { name: T.confirm.title })).textContent).toContain(T.confirm.discard)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('needs every secret copied when secretCount is 2', async () => {
    const onClose = vi.fn()
    const onCopy = vi.fn().mockResolvedValue(true)
    render(
      <OneTimeSecretDialog open title='Zugang' secretCount={2} onClose={onClose}>
        <OneTimeSecretField id='a' label='Key' copyLabel='Key kopieren' value='k' onCopy={onCopy} />
        <OneTimeSecretField id='b' label='Token' copyLabel='Token kopieren' value='t' onCopy={onCopy} />
      </OneTimeSecretDialog>,
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Key kopieren' }))
    await waitFor(() => expect(onCopy).toHaveBeenCalledWith('k'))
    await act(async () => { await Promise.resolve() })
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect((await screen.findByRole('alertdialog', { name: T.confirm.title })).textContent).toContain(T.confirm.back)
    expect(onClose).not.toHaveBeenCalled()
  })
})
