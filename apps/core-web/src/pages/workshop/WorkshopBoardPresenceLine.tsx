import { useTranslation } from 'react-i18next'
import { boardPresenceDotClass, boardPresenceText, type BoardPresence } from './workshop-board-presence'

/** Status dot and short text under a mechanic column name: "da seit 07:02", "Pause", "Abwesend bis …" (AUT-1868). */
export function WorkshopBoardPresenceLine({ presence }: { presence: BoardPresence }) {
  const { t } = useTranslation('workshop')
  const onLeave = presence.presenceStatus === 'ON_LEAVE'
  return (
    <span
      data-testid="board-column-presence"
      data-presence={presence.presenceStatus}
      className={`flex items-center gap-1.5 text-xs ${onLeave ? 'font-medium text-destructive' : 'text-muted-foreground'}`}
    >
      <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${boardPresenceDotClass(presence.presenceStatus)}`} />
      {boardPresenceText(t, presence)}
    </span>
  )
}
