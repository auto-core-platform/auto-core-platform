import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState, type ComponentProps } from 'react'
import { expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import deWorkshop from '../../../../../../locales/de/workshop.json'
import { CheckInConditionStep } from './CheckInConditionStep'
import { useCheckInPhotoCapture } from './useCheckInPhotoCapture'

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))

type Props = ComponentProps<typeof CheckInConditionStep>
const draft = {
  odometer: 88000, fuel_level: 60, items_left: '', key_count: 0, warning_lights: [], damage_markers: [],
  condition: { tyre_season: 'UNKNOWN', exterior_notes: '', interior_notes: '' },
} as Props['draft']

type HarnessProps = {
  pendingUploadIds?: string[]
  failedUploadIds?: string[]
  media?: Props['media']
  onQueuePhoto?: (file: File, id: string) => Promise<unknown>
  onRetryUploads?: () => void
}

function Harness({ pendingUploadIds = [], failedUploadIds = [], media, onQueuePhoto = vi.fn(), onRetryUploads = vi.fn() }: HarnessProps) {
  const [queued, setQueued] = useState<Props['media']>([])
  const capture = useCheckInPhotoCapture({
    readOnly: false,
    onRegisterPreview: vi.fn(),
    onQueuePhoto,
    onQueued: (item) => setQueued((previous) => [...previous, item]),
  })
  return (
    <CheckInConditionStep
      orderId="order-1" draft={draft} readOnly={false} expectedRevision={1} media={media ?? queued} localPreviewUrls={{}}
      capture={capture} failedUploadIds={failedUploadIds} onPatch={vi.fn()}
      pendingUploadIds={[...pendingUploadIds, ...queued.map((item) => item.id)]} onRetryUploads={onRetryUploads}
      rejected={{ photos: [], onRemove: vi.fn() }}
      onRemovePhoto={vi.fn()} removingPhotoIds={[]}
    />
  )
}

function show(pendingUploadIds: string[]) {
  const onRetryUploads = vi.fn()
  render(<Harness pendingUploadIds={pendingUploadIds} onRetryUploads={onRetryUploads} />)
  return onRetryUploads
}

const photo = (name: string) => new File(['x'], name, { type: 'image/jpeg' })
const pick = (testId: string, files: File[]) => fireEvent.change(screen.getByTestId(testId), { target: { files } })
const progressText = (done: number, total: number) =>
  deWorkshop.checkIn.media.progress.replace('{{done}}', String(done)).replace('{{total}}', String(total))
const retryUploads = deWorkshop.checkIn.actions.retry
const waiting = deWorkshop.checkIn.media.pendingUploads_other.replace('{{count}}', '2')

it('says how many photos still wait and offers to retry them', () => {
  const onRetryUploads = show(['photo-a', 'photo-b'])

  expect(screen.getByText(waiting)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: retryUploads }))
  expect(onRetryUploads).toHaveBeenCalledTimes(1)
})

it('offers no retry when nothing waits', () => {
  show([])
  expect(screen.queryByRole('button', { name: retryUploads })).not.toBeInTheDocument()
})

it('keeps the camera input single and lets the gallery take several pictures', () => {
  render(<Harness />)

  expect(screen.getByTestId('check-in-camera-input')).toHaveAttribute('capture', 'environment')
  expect(screen.getByTestId('check-in-camera-input')).not.toHaveAttribute('multiple')
  expect(screen.getByTestId('check-in-gallery-input')).not.toHaveAttribute('capture')
  expect(screen.getByTestId('check-in-gallery-input')).toHaveAttribute('multiple')
  expect(screen.getByRole('button', { name: deWorkshop.checkIn.media.gallery })).toBeEnabled()
})

it('queues eight picked pictures one after another, shows the progress and selects none for a damage', async () => {
  let running = 0
  let most = 0
  const onQueuePhoto = vi.fn(async () => {
    most = Math.max(most, ++running)
    await Promise.resolve()
    running -= 1
  })
  render(<Harness onQueuePhoto={onQueuePhoto} />)

  pick('check-in-gallery-input', Array.from({ length: 8 }, (_, index) => photo(`${index}.jpg`)))

  await waitFor(() => expect(screen.getAllByTestId('check-in-photo')).toHaveLength(8))
  expect(onQueuePhoto).toHaveBeenCalledTimes(8)
  expect(most).toBe(1)
  expect(screen.getByTestId('check-in-photo-progress')).toHaveTextContent(progressText(0, 8))
  expect(screen.queryAllByRole('button', { pressed: true })).toEqual([])
})

it('selects a single picked picture for the next damage and shows no progress', async () => {
  render(<Harness />)

  pick('check-in-gallery-input', [photo('one.jpg')])

  await waitFor(() => expect(screen.getAllByRole('button', { pressed: true })).toHaveLength(1))
  expect(screen.queryByTestId('check-in-photo-progress')).not.toBeInTheDocument()
})

it('names a picture that could not be taken over and queues only that one again', async () => {
  let fail = true
  const onQueuePhoto = vi.fn(async (file: File) => {
    if (file.name === 'IMG_2.jpg' && fail) throw Object.assign(new Error('full'), { code: 'CHECK_IN_OFFLINE_QUOTA' })
  })
  render(<Harness onQueuePhoto={onQueuePhoto} />)
  pick('check-in-gallery-input', [photo('IMG_1.jpg'), photo('IMG_2.jpg'), photo('IMG_3.jpg')])

  const named = deWorkshop.checkIn.media.notAdded.replace('{{names}}', 'IMG_2.jpg')
  expect(await screen.findByText(named)).toBeInTheDocument()
  await waitFor(() => expect(screen.getAllByTestId('check-in-photo')).toHaveLength(2))

  fail = false
  onQueuePhoto.mockClear()
  fireEvent.click(screen.getByRole('button', { name: deWorkshop.checkIn.actions.retryPhotoSelection }))

  await waitFor(() => expect(screen.getAllByTestId('check-in-photo')).toHaveLength(3))
  expect(onQueuePhoto.mock.calls.map(([file]) => file.name)).toEqual(['IMG_2.jpg'])
  expect(screen.queryByText(named)).not.toBeInTheDocument()
})

it('marks the picture whose upload failed', () => {
  const media = ['photo-a', 'photo-b'].map((id) => ({
    id, purpose: 'CHECK_IN' as const, mime_type: 'image/jpeg', size_bytes: 1,
  }))
  render(<Harness media={media} pendingUploadIds={['photo-b']} failedUploadIds={['photo-b']} />)

  const [sent, failed] = screen.getAllByTestId('check-in-photo')
  expect(failed).toHaveTextContent(deWorkshop.checkIn.media.uploadFailed)
  expect(sent).not.toHaveTextContent(deWorkshop.checkIn.media.uploadFailed)
})
