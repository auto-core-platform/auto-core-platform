import { fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import deWorkshop from '../../../../../../locales/de/workshop.json'
import { CheckInConditionStep } from './CheckInConditionStep'

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))

type Props = ComponentProps<typeof CheckInConditionStep>
const draft = {
  odometer: 88000, fuel_level: 60, items_left: '', key_count: 0, warning_lights: [], damage_markers: [],
  condition: { tyre_season: 'UNKNOWN', exterior_notes: '', interior_notes: '' },
} as Props['draft']

function show(pendingUploadIds: string[]) {
  const onRetryUploads = vi.fn()
  render(
    <CheckInConditionStep
      orderId="order-1" draft={draft} readOnly={false} expectedRevision={1} media={[]} localPreviewUrls={{}}
      onRegisterPreview={vi.fn()} onPatch={vi.fn()} onRevisionBump={vi.fn()} onMediaUploaded={vi.fn()}
      onQueuePhoto={vi.fn()} pendingUploadIds={pendingUploadIds} onRetryUploads={onRetryUploads}
      rejected={{ photos: [], onRemove: vi.fn() }}
      onRemovePhoto={vi.fn()} removingPhotoIds={[]}
    />,
  )
  return onRetryUploads
}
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
