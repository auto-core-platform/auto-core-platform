import type { RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Camera, Loader2, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { MediaTileData, UploadState } from '../types'
import { MediaTiles } from './MediaTiles'

type MediaSectionProps = {
  uploadState: UploadState
  fileInputRef: RefObject<HTMLInputElement | null>
  photoInputRef: RefObject<HTMLInputElement | null>
  onPickFile: () => void
  onPickPhoto: () => void
  onFilesSelected: (files: File[]) => void
  onRemove: (key: string) => void
  onRetry: (key: string) => void
  tiles?: MediaTileData[]
  locked?: boolean
  loadFailed?: boolean
  onReload?: () => void
  attachedCount?: number
  sentCount?: number
  /** Files that are sent once the connection is back. */
  waitingCount?: number
}

type UploadActionsProps = Pick<MediaSectionProps, 'uploadState' | 'onPickPhoto' | 'onPickFile'>

function UploadActions({ uploadState, onPickPhoto, onPickFile }: UploadActionsProps) {
  const { t } = useTranslation('workshop')
  const uploading = uploadState === 'uploading'
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <Button className="min-h-11 gap-2" disabled={uploading} onClick={onPickPhoto}>
          {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
          {t('mechanic.taskDetail.media.photoFinding')}
        </Button>
        <Button variant="outline" className="min-h-11 gap-2" disabled={uploading} onClick={onPickFile}>
          {uploading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              {t('mechanic.taskDetail.media.uploading')}
            </>
          ) : (
            <>
              <Upload className="h-4 w-4" />
              {t('mechanic.taskDetail.media.upload')}
            </>
          )}
        </Button>
        {uploadState === 'done' && (
          <span className="text-sm text-success font-medium">{t('mechanic.taskDetail.media.uploaded')}</span>
        )}
        {uploadState === 'error' && (
          <span className="text-sm text-destructive">{t('mechanic.taskDetail.media.failed')}</span>
        )}
      </div>
      {uploadState === 'error' && (
        <p className="mt-2 text-xs text-muted-foreground">{t('mechanic.taskDetail.media.acceptedTypes')}</p>
      )}
    </>
  )
}

function MediaNotes({ waitingCount, sentCount, attachedCount }: { waitingCount: number; sentCount: number; attachedCount: number }) {
  const { t } = useTranslation('workshop')
  return (
    <>
      {waitingCount > 0 && (
        <p className="mt-2 text-sm font-medium text-warning" role="status">
          {t('mechanic.taskDetail.media.waiting', { count: waitingCount })}
        </p>
      )}
      {sentCount > 0 && (
        <p className="mt-3 text-sm text-muted-foreground">{t('mechanic.taskDetail.media.alreadySent', { count: sentCount })}</p>
      )}
      {attachedCount > 0 && (
        <p className="mt-3 text-sm text-muted-foreground">
          {t('mechanic.taskDetail.media.attached', { count: attachedCount })}
        </p>
      )}
    </>
  )
}

function LoadFailed({ onReload }: { onReload?: () => void }) {
  const { t } = useTranslation('workshop')
  return (
    <div role="alert" className="mt-3 flex flex-wrap items-center gap-2">
      <p className="text-sm text-destructive">{t('mechanic.taskDetail.media.loadFailed')}</p>
      <Button variant="outline" className="min-h-11" onClick={onReload}>
        {t('mechanic.taskDetail.media.reload')}
      </Button>
    </div>
  )
}

export function MediaSection({
  uploadState,
  fileInputRef,
  photoInputRef,
  onPickFile,
  onPickPhoto,
  onFilesSelected,
  onRemove,
  onRetry,
  tiles = [],
  locked = false,
  loadFailed = false,
  onReload,
  attachedCount = 0,
  sentCount = 0,
  waitingCount = 0,
}: MediaSectionProps) {
  const { t } = useTranslation('workshop')
  const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])]
    if (files.length > 0) onFilesSelected(files)
    event.target.value = ''
  }

  return (
    <div>
      <p className="mb-2 text-sm font-medium">{t('mechanic.taskDetail.media.title')}</p>
        <UploadActions uploadState={uploadState} onPickPhoto={onPickPhoto} onPickFile={onPickFile} />
        <MediaNotes waitingCount={waitingCount} sentCount={sentCount} attachedCount={attachedCount} />
        {loadFailed && <LoadFailed onReload={onReload} />}
        <MediaTiles tiles={tiles} locked={locked} onRemove={onRemove} onRetry={onRetry} />
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime"
          className="hidden"
          onChange={handleChange}
        />
        {/* Opens the rear camera on a phone or tablet; the photo goes through the same upload flow. */}
        <input
          ref={photoInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={handleChange}
        />
    </div>
  )
}
