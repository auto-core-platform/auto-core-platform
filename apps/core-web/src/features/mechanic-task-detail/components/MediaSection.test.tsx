import { createRef } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeUiLanguage } from '@/lib/i18n'
import { findSmallTouchTargets } from '@/test/touch-targets'
import type { MediaTileData } from '../types'
import { MediaSection } from './MediaSection'

beforeEach(async () => {
  await changeUiLanguage('en')
})

afterEach(cleanup)

function tile(overrides: Partial<MediaTileData> = {}): MediaTileData {
  return { key: 'm1', name: null, number: 1, url: 'blob:preview', isVideo: false, status: 'ready', ...overrides }
}

function renderSection(overrides: Partial<React.ComponentProps<typeof MediaSection>> = {}) {
  const props: React.ComponentProps<typeof MediaSection> = {
    uploadState: 'idle',
    fileInputRef: createRef<HTMLInputElement>(),
    photoInputRef: createRef<HTMLInputElement>(),
    onPickFile: vi.fn(),
    onPickPhoto: vi.fn(),
    onFilesSelected: vi.fn(),
    onRemove: vi.fn(),
    onRetry: vi.fn(),
    ...overrides,
  }
  return { ...render(<MediaSection {...props} />), props }
}

describe('MediaSection photo finding', () => {
  it('has a rear camera input for images next to the file chooser', () => {
    const { container } = renderSection()

    const camera = container.querySelector('input[capture="environment"]')
    expect(camera).toHaveAttribute('type', 'file')
    expect(camera).toHaveAttribute('accept', 'image/*')
    expect(container.querySelectorAll('input[type="file"]')).toHaveLength(2)
    expect(container.querySelectorAll('input[type="file"]:not([capture])')).toHaveLength(1)
  })

  it('opens the camera from the Photo finding button', () => {
    const { props } = renderSection()

    fireEvent.click(screen.getByRole('button', { name: 'Photo finding' }))

    expect(props.onPickPhoto).toHaveBeenCalledTimes(1)
    expect(props.onPickFile).not.toHaveBeenCalled()
  })

  it('hands a captured photo to the upload flow', () => {
    const { container, props } = renderSection()
    const photo = new File(['jpeg'], 'finding.jpg', { type: 'image/jpeg' })

    fireEvent.change(container.querySelector('input[capture="environment"]') as HTMLInputElement, { target: { files: [photo] } })

    expect(props.onFilesSelected).toHaveBeenCalledWith([photo])
  })

  it('disables both buttons while uploading and keeps 44px targets', () => {
    const { container } = renderSection({ uploadState: 'uploading' })

    expect(screen.getByRole('button', { name: 'Photo finding' })).toBeDisabled()
    expect(screen.getByRole('button', { name: /Uploading/ })).toBeDisabled()
    expect(findSmallTouchTargets(container)).toEqual([])
  })

  it('previews attached photos and shows how many are sent with the finding', () => {
    renderSection({ tiles: [tile({ name: 'brake-disc.jpg' })], attachedCount: 1 })

    expect(screen.getByRole('img', { name: 'brake-disc.jpg' })).toHaveAttribute('src', 'blob:preview')
    expect(screen.getByRole('link')).toHaveAttribute('href', 'blob:preview')
    expect(screen.getByText('1 file is sent with the finding')).toBeInTheDocument()
  })

  it('shows no photo list when nothing was uploaded', () => {
    renderSection()

    expect(screen.queryByRole('list', { name: 'Task photos' })).not.toBeInTheDocument()
  })
})

describe('MediaSection several photos (AUT-3208)', () => {
  it('lets the file chooser take several files', () => {
    const { container, props } = renderSection()
    const chooser = container.querySelector('input[type="file"]:not([capture])') as HTMLInputElement
    const files = [new File(['a'], 'a.jpg', { type: 'image/jpeg' }), new File(['b'], 'b.jpg', { type: 'image/jpeg' })]

    expect(chooser.multiple).toBe(true)
    fireEvent.change(chooser, { target: { files } })
    expect(props.onFilesSelected).toHaveBeenCalledWith(files)
  })

  it('offers remove for unsent photos, send again for failed ones and nothing for sent ones', () => {
    const { container, props } = renderSection({
      tiles: [
        tile({ key: 'sent', number: 1, status: 'sent' }),
        tile({ key: 'ready', number: 2 }),
        tile({ key: 'busy', number: 3, status: 'uploading' }),
        tile({ key: 'broken', number: 4, status: 'failed' }),
      ],
    })

    expect(screen.getByText('Sent')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Remove: Photo 1' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Remove: Photo 3' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Remove: Photo 2' }))
    expect(props.onRemove).toHaveBeenCalledWith('ready')
    fireEvent.click(screen.getByRole('button', { name: 'Send again' }))
    expect(props.onRetry).toHaveBeenCalledWith('broken')
    expect(findSmallTouchTargets(container)).toEqual([])
  })

  it('blocks photo changes while a finding is being sent', () => {
    renderSection({ tiles: [tile()], locked: true })

    expect(screen.getByRole('button', { name: 'Remove: Photo 1' })).toBeDisabled()
  })

  it('names a failed photo load in German and offers a reload', async () => {
    await changeUiLanguage('de')
    const onReload = vi.fn()
    renderSection({ loadFailed: true, onReload })

    expect(screen.getByRole('alert')).toHaveTextContent('Fotos nicht geladen')
    fireEvent.click(screen.getByRole('button', { name: 'Neu laden' }))
    expect(onReload).toHaveBeenCalled()
  })
})

describe('MediaSection file types (AUT-2611)', () => {
  const types = 'Erlaubt: JPEG, PNG, WebP, MP4, MOV'

  it.each(['idle', 'uploading', 'done'] as const)('hides the allowed file types while %s', async (uploadState) => {
    await changeUiLanguage('de')
    renderSection({ uploadState })
    expect(screen.queryByText(types)).toBeNull()
  })

  it('shows the allowed file types only after a failed upload', async () => {
    await changeUiLanguage('de')
    renderSection({ uploadState: 'error' })
    expect(screen.getByText(types)).toBeInTheDocument()
  })
})

describe('MediaSection waiting files (AUT-3198)', () => {
  it('says how many files wait for the connection and keeps the buttons usable', () => {
    renderSection({ waitingCount: 1 })

    expect(screen.getByRole('status')).toHaveTextContent('1 file waiting for connection')
    expect(screen.getByRole('button', { name: 'Photo finding' })).toBeEnabled()
  })

  it('uses the German plural', async () => {
    await changeUiLanguage('de')
    renderSection({ waitingCount: 2 })

    expect(screen.getByRole('status')).toHaveTextContent('2 Dateien warten auf Verbindung')
  })
})
