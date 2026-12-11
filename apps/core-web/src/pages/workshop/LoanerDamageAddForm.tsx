import { Camera } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Label } from '@/components/ui/label'
import { LoanerFormButton } from './LoanerFormButton'
import { downscalePhoto, LOANER_DAMAGE_SKETCH_ROWS, type LoanerDamageDraft, type LoanerDamageZone } from './loaner-damage'

function ZoneSketch({ zone, onSelect }: { zone: LoanerDamageZone | null; onSelect: (zone: LoanerDamageZone) => void }) {
  const { t } = useTranslation('workshop')
  return (
    <div role='group' aria-label={t('loaner.damage.sketchLabel')} className='mx-auto grid max-w-xs grid-cols-3 gap-2'>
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

function PhotoPicker({ photo, onPhoto }: { photo: string | undefined; onPhoto: (photo: string) => void }) {
  const { t } = useTranslation('workshop')
  const fileInput = useRef<HTMLInputElement>(null)

  async function handleFile(file: File | undefined) {
    if (!file) return
    try {
      onPhoto(await downscalePhoto(file))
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

/** Capture of one new damage: position on the sketch, description, optional camera photo. */
export function LoanerDamageAddForm({ onAdd, full }: { onAdd: (draft: LoanerDamageDraft) => void; full: boolean }) {
  const { t } = useTranslation('workshop')
  const noteId = useId()
  const [zone, setZone] = useState<LoanerDamageZone | null>(null)
  const [note, setNote] = useState('')
  const [photo, setPhoto] = useState<string | undefined>()
  const [error, setError] = useState<'zone' | 'note' | null>(null)

  function handleAdd() {
    if (!zone) return setError('zone')
    if (note.trim() === '') return setError('note')
    onAdd({ key: crypto.randomUUID(), zone, note: note.trim(), photoDataUrl: photo })
    setZone(null)
    setNote('')
    setPhoto(undefined)
    setError(null)
  }

  return (
    <div className='space-y-3 rounded-md border border-dashed border-border p-3' data-testid='loaner-damage-add'>
      <ZoneSketch zone={zone} onSelect={setZone} />
      {error === 'zone' ? (
        <p role='alert' className='text-sm text-destructive'>
          {t('loaner.damage.zoneRequired')}
        </p>
      ) : null}
      <div className='space-y-2'>
        <Label htmlFor={noteId}>{t('loaner.damage.noteLabel')}</Label>
        <input
          id={noteId}
          className='flex h-11 w-full rounded-md border border-input bg-background px-3 text-base md:text-sm'
          value={note}
          maxLength={500}
          aria-invalid={error === 'note'}
          onChange={(event) => setNote(event.target.value)}
        />
        {error === 'note' ? (
          <p role='alert' className='text-sm text-destructive'>
            {t('loaner.damage.noteRequired')}
          </p>
        ) : null}
      </div>
      <div className='flex flex-wrap items-center gap-2'>
        <PhotoPicker photo={photo} onPhoto={setPhoto} />
        <LoanerFormButton className='ml-auto h-11' disabled={full} onClick={handleAdd}>
          {t('loaner.damage.add')}
        </LoanerFormButton>
      </div>
    </div>
  )
}
