import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import deSettings from '../../../../../../locales/de/settings.json'
import { registerGermanUiForTests } from '@/test/german-ui'

import { ScannerSecretsDialog } from './ScannerSecretsDialog'

registerGermanUiForTests()

const T = deSettings.oneTimeSecret
const S = deSettings.scanner
const secrets = { basicUsername: 'scn_user', accessKey: 'key-123', authenticationToken: 'token-456' }
const writeText = vi.fn().mockResolvedValue(undefined)

beforeEach(() => {
  writeText.mockClear()
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
})
afterEach(cleanup)

async function copy(label: string) {
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(`${deSettings.scanner.actions.copy} ${label}$`) }))
  await act(async () => { await Promise.resolve() })
}

describe('ScannerSecretsDialog close prompt', () => {
  it('still asks after only the endpoint and username were copied', async () => {
    const onClose = vi.fn()
    render(<ScannerSecretsDialog secrets={secrets as never} onClose={onClose} />)
    await copy(S.endpointLabel)
    await copy(S.secretsDialog.username)
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2))
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect((await screen.findByRole('alertdialog', { name: T.confirm.title })).textContent).toContain(T.confirm.back)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('still asks after only the access key was copied', async () => {
    const onClose = vi.fn()
    render(<ScannerSecretsDialog secrets={secrets as never} onClose={onClose} />)
    await copy(S.secretsDialog.accessKey)
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('key-123'))
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect((await screen.findByRole('alertdialog', { name: T.confirm.title })).textContent).toContain(T.confirm.discard)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('closes without asking once access key and token were copied', async () => {
    const onClose = vi.fn()
    render(<ScannerSecretsDialog secrets={secrets as never} onClose={onClose} />)
    await copy(S.secretsDialog.accessKey)
    await copy(S.secretsDialog.token)
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('token-456'))
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })
})
