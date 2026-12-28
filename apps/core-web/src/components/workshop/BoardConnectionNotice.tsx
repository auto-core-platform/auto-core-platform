import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useRealtimeOffline } from '@/features/realtime/realtime-connection'
import { useNowMinute } from '@/pages/workshop/useNowMinute'
import { formatBoardCompletedAt } from '@/pages/workshop/workshop-board-schedule'

type BoardConnectionNoticeProps = {
  /** When the shown board was loaded (ms since epoch); 0 while there is none. */
  loadedAt: number
  /** Loads the board once more when the connection is back: events sent meanwhile are lost. */
  onReconnect: () => void
}

export function BoardConnectionNotice({ loadedAt, onReconnect }: BoardConnectionNoticeProps) {
  const { t } = useTranslation('workshop')
  const offline = useRealtimeOffline()
  const nowMs = useNowMinute()
  const wasOffline = React.useRef(false)

  React.useEffect(() => {
    if (offline) {
      wasOffline.current = true
    } else if (wasOffline.current) {
      wasOffline.current = false
      onReconnect()
    }
  }, [offline, onReconnect])

  if (!offline || !loadedAt) return null
  const stamp = formatBoardCompletedAt(new Date(loadedAt).toISOString(), nowMs)
  if (!stamp) return null

  return (
    <p role="status" data-testid="board-connection-notice" className="text-sm font-medium text-warning">
      {t('board.connectionLost', { time: stamp.day ? `${stamp.day} ${stamp.time}` : stamp.time })}
    </p>
  )
}
