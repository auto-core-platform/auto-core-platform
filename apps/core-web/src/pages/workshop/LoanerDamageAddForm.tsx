import { Camera } from 'lucide-react'
import { useEffect, useId, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Label } from '@/components/ui/label'
import { LoanerFormButton } from './LoanerFormButton'
import { downscalePhoto, LOANER_DAMAGE_SKETCH_ROWS, type LoanerDamageZone } from './loaner-damage'
import type { LoanerDamageCapture } from './use-loaner-damage-capture'

type SketchProps = {
  zone: LoanerDamageZone | null
  errorId: string | undefined
  groupRef: React.Ref<HTMLDivElement>
  onSelect: (zone: LoanerDamageZone) => void
}

function ZoneSketch({ zone, errorId, groupRef, onSelect }: SketchProps) {
  const { t } = useTranslation('workshop')
  return (
    <div ref={groupRef} role='group' aria-label={t('loaner.damage.sketchLabel')} aria-describedby={errorId} className='mx-auto grid max-w-xs grid-cols-3 gap-2'>
      {LOANER_DAMAGE_SKETCH_ROWS.flat().map((cell) => (
        <LoanerFormButton
          key={cell}
          type='button'
          variant={zone === cell ? 'default' : 'outline'}
          aria-pressed={zone === cell}
          className='h-11 min-w-11 px-1 text-xs'
          onClick={() => onSelect(cell)}
        >
          {t(`loaner.damage.zone.${cell}`)}
        </LoanerFormButton>
      ))}
    </div>
  )
}

function PhotoPicker({ photo, onFile }: { photo: string | undefined; onFile: (processing: Promise<string>) => Promise<void> }) {
  const { t } = useTranslation('workshop')
  const fileInput = useRef<HTMLInputElement>(null)

  async function handleFile(file: File | undefined) {
    if (!file) return
    try {
      await onFile(downscalePhoto(file))
    } catch {
      toast.error(t('loaner.damage.photoFailed'))
    }
  }

  return (
    <>
      <input
        ref={fileInput}
        type='file'
        accept='image/*'
        capture='environment'
        className='sr-only'
        tabIndex={-1}
        aria-label={t('loaner.damage.photoInput')}
        data-testid='loaner-damage-photo-input'
        onChange={(event) => {
          void handleFile(event.target.files?.[0])
          event.target.value = ''
        }}
      />
      <LoanerFormButton type='button' variant='outline' className='h-11' onClick={() => fileInput.current?.click()}>
        <Camera className='mr-2 h-4 w-4' />
        {photo ? t('loaner.damage.photoReplace') : t('loaner.damage.photoAdd')}
      </LoanerFormButton>
      {photo ? <img src={photo} alt={t('loaner.damage.photoAlt')} className='h-11 w-11 rounded object-cover' /> : null}
    </>
  )
}

/** Scrolls and focuses the field a save attempt found missing. */
function useJumpToMissing(jump: LoanerDamageCapture['jump']) {
  const sketchRef = useRef<HTMLDivElement>(null)
  const noteRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!jump) return
    const target = jump.field === 'zone' ? sketchRef.current?.querySelector('button') : noteRef.current
    target?.focus({ preventScroll: true })
    target?.scrollIntoView?.({ block: 'center' })
  }, [jump])
  return { sketchRef, noteRef }
}

/** Capture of one new damage: position on the sketch, description, optional camera photo. */
export function LoanerDamageAddForm({ capture }: { capture: LoanerDamageCapture }) {
  const { t } = useTranslation('workshop')
  const noteId = useId()
  const errorId = `${noteId}-error`
  const { entry, error, full, patch } = capture
  const { sketchRef, noteRef } = useJumpToMissing(capture.jump)

  return (
    <div className='space-y-3 rounded-md border border-dashed border-border p-3' data-testid='loaner-damage-add'>
      <fieldset className='min-w-0 space-y-3' disabled={full}>
        <ZoneSketch
          zone={entry.zone}
          errorId={error === 'zone' ? errorId : undefined}
          groupRef={sketchRef}
          onSelect={(zone) => patch({ zone })}
        />
        {error === 'zone' ? (
          <p id={errorId} role='alert' className='text-sm text-destructive'>
            {t('loaner.damage.zoneRequired')}
          </p>
        ) : null}
        <div className='space-y-2'>
          <Label htmlFor={noteId}>{t('loaner.damage.noteLabel')}</Label>
          <input
            ref={noteRef}
            id={noteId}
            className='flex h-11 w-full rounded-md border border-input bg-background px-3 text-base md:text-sm'
            value={entry.note}
            maxLength={500}
            aria-invalid={error === 'note'}
            aria-describedby={error === 'note' ? errorId : undefined}
            onChange={(event) => patch({ note: event.target.value })}
          />
          {error === 'note' ? (
            <p id={errorId} role='alert' className='text-sm text-destructive'>
              {t('loaner.damage.noteRequired')}
            </p>
          ) : null}
        </div>
        <div className='flex flex-wrap items-center gap-2'>
          <PhotoPicker photo={entry.photo} onFile={capture.takePhoto} />
          <LoanerFormButton className='ml-auto h-11' disabled={full || capture.photoPending} onClick={capture.add}>
            {t('loaner.damage.add')}
          </LoanerFormButton>
        </div>
      </fieldset>
      {full ? <p className='text-sm text-muted-foreground'>{t('loaner.damage.full')}</p> : null}
      {capture.begun ? (
        <LoanerFormButton variant='ghost' className='h-11' onClick={capture.clear}>
          {t('loaner.damage.clear')}
        </LoanerFormButton>
      ) : null}
    </div>
  )
}
