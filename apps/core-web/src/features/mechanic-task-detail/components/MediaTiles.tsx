import { useTranslation } from 'react-i18next'
import { Film, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { MediaTileData } from '../types'

type TileActions = {
  /** True while a finding is being sent or a photo removed: nothing may change under it. */
  locked: boolean
  onRemove: (key: string) => void
  onRetry: (key: string) => void
}

function TilePreview({ tile, label }: { tile: MediaTileData; label: string }) {
  let content = <span className="block break-all p-1 text-xs">{label}</span>
  if (tile.isVideo) content = <Film className="m-auto h-8 w-8 text-muted-foreground" aria-label={label} />
  else if (tile.url) content = <img src={tile.url} alt={label} className="h-full w-full object-cover" />

  const box = 'flex h-28 min-h-11 w-28 min-w-11 overflow-hidden rounded-md border border-border bg-muted'
  if (!tile.url) return <div className={box}>{content}</div>
  return (
    <a href={tile.url} target="_blank" rel="noreferrer" className={box}>
      {content}
    </a>
  )
}

function TileStatus({ status }: { status: MediaTileData['status'] }) {
  const { t } = useTranslation('workshop')
  if (status === 'ready') return null
  const text = {
    waiting: t('mechanic.taskDetail.media.queued'),
    offline: t('mechanic.taskDetail.saveState.waiting'),
    uploading: t('mechanic.taskDetail.media.uploading'),
    failed: t('mechanic.taskDetail.media.failedShort'),
    sent: t('mechanic.taskDetail.media.sent'),
  }[status]
  return (
    <p className={cn('mt-1 flex items-center gap-1 text-xs text-muted-foreground', status === 'failed' && 'text-destructive')}>
      {status === 'uploading' && <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />}
      {text}
    </p>
  )
}

function Tile({ tile, locked, onRemove, onRetry }: TileActions & { tile: MediaTileData }) {
  const { t } = useTranslation('workshop')
  const numbered = tile.isVideo
    ? t('mechanic.taskDetail.media.videoNumber', { number: tile.number })
    : t('mechanic.taskDetail.media.photoNumber', { number: tile.number })
  const label = tile.name ?? numbered
  const removable = tile.status !== 'sent' && tile.status !== 'uploading'

  return (
    <li className="w-28">
      <TilePreview tile={tile} label={label} />
      <TileStatus status={tile.status} />
      {tile.status === 'failed' && (
        <Button variant="outline" className="mt-1 min-h-11 w-full px-1 text-xs" disabled={locked} onClick={() => onRetry(tile.key)}>
          {t('mechanic.taskDetail.media.retry')}
        </Button>
      )}
      {removable && (
        <Button
          variant="outline"
          className="mt-1 min-h-11 w-full px-1 text-xs"
          disabled={locked}
          aria-label={`${t('mechanic.taskDetail.media.remove')}: ${label}`}
          onClick={() => onRemove(tile.key)}
        >
          {t('mechanic.taskDetail.media.remove')}
        </Button>
      )}
    </li>
  )
}

export function MediaTiles({ tiles, ...actions }: TileActions & { tiles: MediaTileData[] }) {
  const { t } = useTranslation('workshop')
  if (tiles.length === 0) return null
  return (
    <ul className="mt-2 flex flex-wrap gap-2" aria-label={t('mechanic.taskDetail.media.attachedList')}>
      {tiles.map((tile) => (
        <Tile key={tile.key} tile={tile} {...actions} />
      ))}
    </ul>
  )
}
