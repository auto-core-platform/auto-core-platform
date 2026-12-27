import type { MechanicTaskMedia } from '@/api/mechanic'
import type { MediaAttachment, MediaTileData, QueuedUpload } from './types'

type TileSources = {
  serverMedia: MechanicTaskMedia[]
  /** Uploaded on this device since the page opened. */
  attachments: MediaAttachment[]
  queue: QueuedUpload[]
  sentIds: ReadonlySet<string>
  removedIds: ReadonlySet<string>
}

type StoredTile = Omit<MediaTileData, 'number' | 'status'>

const isVideo = (mimeType: string) => mimeType.startsWith('video/')

/** All photos of the task: stored ones first (a local preview wins over the signed URL), then the upload queue. */
export function buildMediaTiles({ serverMedia, attachments, queue, sentIds, removedIds }: TileSources): MediaTileData[] {
  const stored = new Map<string, StoredTile>()
  for (const media of serverMedia) {
    stored.set(media.id, { key: media.id, name: null, url: media.url, isVideo: isVideo(media.mimeType) })
  }
  for (const item of attachments) {
    const url = item.previewUrl ?? stored.get(item.id)?.url ?? null
    stored.set(item.id, { key: item.id, name: item.name, url, isVideo: isVideo(item.mimeType) })
  }
  const serverSent = new Set(serverMedia.filter((media) => media.sent).map((media) => media.id))

  const storedTiles = [...stored.values()]
    .filter((tile) => !removedIds.has(tile.key))
    .map((tile) => ({
      ...tile,
      status: sentIds.has(tile.key) || serverSent.has(tile.key) ? ('sent' as const) : ('ready' as const),
    }))
  const queuedTiles = queue.map((item) => ({
    key: item.key,
    name: item.file.name,
    url: item.previewUrl,
    isVideo: isVideo(item.file.type),
    status: item.status,
  }))
  return [...storedTiles, ...queuedTiles].map((tile, index) => ({ ...tile, number: index + 1 }))
}
