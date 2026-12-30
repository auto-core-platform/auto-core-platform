import type { WorkshopLineItemType } from '@/api/types'

type MarkableLine = {
  id: string
  type?: WorkshopLineItemType
  linkedLineId?: string | null
  fitmentNotes?: string
  fitmentConfirmedAt?: string
}

/** A line the server has not stored yet has a client id. */
export const isStoredLine = ({ id }: { id: string }) => !id.startsWith('li-') && !id.startsWith('tmp-')

/** AUT-4775: labor and parts can be given away; core and deposit lines belong to their part. */
export const canBeFree = (line: MarkableLine) => isStoredLine(line) && (line.type === 'LABOR' || line.type === 'PART') && !line.linkedLineId

export const needsFitmentCheck = (line: MarkableLine) => isStoredLine(line) && line.type === 'PART' && Boolean(line.fitmentNotes) && !line.fitmentConfirmedAt
