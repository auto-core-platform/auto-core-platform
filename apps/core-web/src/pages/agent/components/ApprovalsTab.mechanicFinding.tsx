import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentProposal } from '@/api/agent-proposals'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { useOrderMechanicFindings } from '@/components/workshop/MechanicFindingAdvisorPanel'
import { MechanicFindingLines } from '@/components/workshop/MechanicFindingLines'
import { parseFindingLines, type FindingLine } from '@/lib/mechanic-finding-lines'

const MECHANIC_FINDING_ACTION = 'workshop_order.mechanic_finding'

export const isMechanicFindingAction = (actionType: string) => actionType === MECHANIC_FINDING_ACTION

type FindingPayload = { orderId: string | null; text: string | null; mediaCount: number; lines: FindingLine[] }

const asRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

/** Finding text and photo count as stored on the proposal; no request needed. */
export function parseFindingPayload(payload: unknown): FindingPayload {
  const record = asRecord(payload)
  const finding = asRecord(record.finding)
  return {
    orderId: typeof record.workshop_order_id === 'string' ? record.workshop_order_id : null,
    text: typeof finding.text === 'string' && finding.text.trim() ? finding.text : null,
    mediaCount: Array.isArray(finding.media) ? finding.media.length : 0,
    lines: parseFindingLines(finding.proposed_line_items ?? record.proposed_line_items),
  }
}

function PhotoThumbnails({ proposalId, photos }: { proposalId: string; photos: PhotoRef[] }) {
  const { t } = useTranslation('agent')
  const [open, setOpen] = useState<PhotoRef | null>(null)
  return (
    <>
      <ul className="flex flex-wrap gap-2" data-testid={`finding-photos-${proposalId}`}>
        {photos.map((photo, index) => (
          <li key={photo.id}>
            <button
              type="button"
              onClick={() => setOpen(photo)}
              className="block min-h-11 min-w-11 overflow-hidden rounded-md border border-border"
              data-testid={`finding-photo-${photo.id}`}
            >
              <img
                src={photo.read_url}
                alt={photo.caption ?? t('approvals.finding.photoAlt', { index: index + 1 })}
                loading="lazy"
                className="h-24 w-24 object-cover"
              />
            </button>
          </li>
        ))}
      </ul>
      <Dialog open={open !== null} onOpenChange={(next) => !next && setOpen(null)}>
        <DialogContent className="max-w-3xl" data-testid="finding-photo-dialog">
          <DialogTitle>{t('approvals.finding.photoTitle')}</DialogTitle>
          <DialogDescription className="sr-only">{open?.caption ?? t('approvals.finding.photoTitle')}</DialogDescription>
          {open && (
            <img
              src={open.read_url}
              alt={open.caption ?? t('approvals.finding.photoTitle')}
              className="max-h-[70vh] w-full object-contain"
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}

type PhotoRef = { id: string; caption: string | null; read_url: string; mime_type: string }

/** Finding text up front, photos as thumbnails (signed URLs of the order's findings); no raw JSON. */
export function MechanicFindingEvidence({ proposal }: { proposal: AgentProposal }) {
  const { t } = useTranslation('agent')
  const { orderId, text, mediaCount, lines } = parseFindingPayload(proposal.payload_json)
  const query = useOrderMechanicFindings(mediaCount > 0 ? orderId : null)
  const photos = (query.data?.find((entry) => entry.proposal_id === proposal.id)?.media ?? []).filter(
    (item) => item.read_url && item.mime_type.startsWith('image/'),
  )

  return (
    <div className="space-y-2" data-testid={`finding-evidence-${proposal.id}`}>
      {text && <p className="whitespace-pre-wrap text-sm text-foreground">{text}</p>}
      <MechanicFindingLines lines={lines} testId={`finding-lines-${proposal.id}`} />
      {mediaCount > 0 && query.isLoading && (
        <p className="text-xs text-muted-foreground">{t('approvals.finding.photosLoading')}</p>
      )}
      {mediaCount > 0 && !query.isLoading && photos.length < mediaCount && (
        <p role="note" className="text-xs text-muted-foreground" data-testid={`finding-photos-missing-${proposal.id}`}>
          {t('approvals.finding.photosUnavailable', { count: mediaCount - photos.length })}
        </p>
      )}
      {photos.length > 0 && <PhotoThumbnails proposalId={proposal.id} photos={photos} />}
    </div>
  )
}
