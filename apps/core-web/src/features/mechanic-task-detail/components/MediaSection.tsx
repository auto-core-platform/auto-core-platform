import type { RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Camera, Loader2, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { MediaAttachment, UploadState } from '../types'

type MediaSectionProps = {
  uploadState: UploadState
  fileInputRef: RefObject<HTMLInputElement | null>
  photoInputRef: RefObject<HTMLInputElement | null>
  onPickFile: () => void
  onPickPhoto: () => void
  onFileSelected: (file: File) => void
  attachments?: MediaAttachment[]
  attachedCount?: number
  sentCount?: number
  /** Files that are sent once the connection is back. */
  waitingCount?: number
}

export function MediaSection({
  uploadState,
  fileInputRef,
  photoInputRef,
  onPickFile,
  onPickPhoto,
  onFileSelected,
  attachments = [],
  attachedCount = attachments.length,
  sentCount = 0,
  waitingCount = 0,
}: MediaSectionProps) {
  const { t } = useTranslation('workshop')
  const uploading = uploadState === 'uploading'
  const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (file) onFileSelected(file)
    event.target.value = ''
  }

  return (
    <div>
      <p className="mb-2 text-sm font-medium">{t('mechanic.taskDetail.media.title')}</p>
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
        {waitingCount > 0 && (
          <p className="mt-2 text-sm font-medium text-warning" role="status">
            {t('mechanic.taskDetail.media.waiting', { count: waitingCount })}
          </p>
        )}
        {sentCount > 0 && (
          <p className="mt-3 text-sm text-muted-foreground">{t('mechanic.taskDetail.media.alreadySent', { count: sentCount })}</p>
        )}
        {attachedCount > 0 && (
          <div className="mt-3">
            <p className="text-sm text-muted-foreground">
              {t('mechanic.taskDetail.media.attached', { count: attachedCount })}
            </p>
            {attachments.length > 0 && (
            <ul className="mt-2 flex flex-wrap gap-2" aria-label={t('mechanic.taskDetail.media.attachedList')}>
              {attachments.map((item) => (
                <li key={item.id} className="h-16 w-16 overflow-hidden rounded-md border border-border bg-muted">
                  {item.previewUrl ? (
                    <img src={item.previewUrl} alt={item.name} className="h-full w-full object-cover" />
                  ) : (
                    <span className="block break-all p-1 text-xs">{item.name}</span>
                  )}
                </li>
              ))}
            </ul>
            )}
          </div>
        )}
        <input
          ref={fileInputRef}
          type="file"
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
