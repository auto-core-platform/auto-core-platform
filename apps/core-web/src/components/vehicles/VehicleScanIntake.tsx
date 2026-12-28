import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { Camera, Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import {
  useCreateRegistrationIntake,
  useDeleteRegistrationIntake,
  useRegistrationUploadAvailability,
  type RegistrationIntakeDetail,
} from '@/api/workshop'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { canUploadRegistrationDocument } from '@/features/actions/action-role-predicates'
import { getErrorMessage } from '@/lib/error-utils'
import { formatIsoDateOnly } from '@/lib/format/display'
import { generateId } from '@/lib/id'
import type { ScanFieldKey, ScanRow } from './vehicle-scan-prefill'
import { useLocalizedCopy, VEHICLE_REGULATORY_FIELDS } from './vehicle-regulatory-copy'

type ScanFields = NonNullable<RegistrationIntakeDetail['evidence']>['fields']
type Props = {
  /** Fills the form and returns one row per recognised value. */
  onRecognised: (fields: ScanFields) => ScanRow[]
}

const isReadable = (intake: RegistrationIntakeDetail) =>
  intake.state !== 'FAILED' &&
  intake.evidence?.documentKind === 'AT_ZULASSUNGSSCHEIN' &&
  !intake.evidence.warnings.includes('ILLEGIBLE')

function useScanLabels() {
  const { t } = useTranslation('vehicles')
  const localized = useLocalizedCopy()
  const labels: Record<ScanFieldKey, string> = {
    plate: t('dialog.plate'),
    vin: t('dialog.vin'),
    make: t('dialog.make'),
    model: t('dialog.model'),
    year: t('dialog.year'),
    firstRegistration: localized(VEHICLE_REGULATORY_FIELDS.firstRegistrationDate),
    co2: 'CO₂',
    holder: t('scan.holder'),
    nationalcode: t('technical.nationalCode'),
  }
  return labels
}

function ScanResult({ rows }: { rows: ScanRow[] }) {
  const { t } = useTranslation('vehicles')
  const labels = useScanLabels()
  return (
    <div role="status" className="space-y-2 rounded-lg border bg-muted/30 p-3 text-sm" data-testid="vehicle-scan-result">
      <p className="font-medium">{t('scan.resultTitle')}</p>
      <ul className="space-y-1">
        {rows.map((row) => (
          <li key={row.key} className="flex flex-wrap items-baseline gap-x-2" data-testid={`vehicle-scan-row-${row.key}`}>
            <span className="text-muted-foreground">{labels[row.key]}</span>
            <span className="break-all font-medium">
              {row.key === 'firstRegistration' ? formatIsoDateOnly(row.value) : row.value}
            </span>
            {(row.status === 'kept' || row.status === 'unsaved') && (
              <span className="text-xs text-muted-foreground">{t(`scan.${row.status}`)}</span>
            )}
            {row.uncertain && <span className="text-xs text-warning">{t('scan.uncertain')}</span>}
          </li>
        ))}
      </ul>
    </div>
  )
}

function ScanUpload({ onRecognised }: Props) {
  const { t } = useTranslation('vehicles')
  const inputRef = useRef<HTMLInputElement>(null)
  const createIntake = useCreateRegistrationIntake()
  const deleteIntake = useDeleteRegistrationIntake()
  const [rows, setRows] = useState<ScanRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  // The upload answers later: fill the form as it is then, and not at all once the dialog is closed.
  const onRecognisedRef = useRef(onRecognised)
  const mounted = useRef(true)
  useEffect(() => {
    onRecognisedRef.current = onRecognised
  })
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  async function read(files: File[]) {
    setRows(null)
    setError(null)
    if (files.length > 2) {
      setError(t('scan.tooManyFiles'))
      return
    }
    try {
      const intake = await createIntake.mutateAsync({
        files,
        sides: files.length > 1 ? ['FRONT', 'BACK'] : ['FRONT'],
        idempotencyKey: generateId(),
      })
      if (mounted.current) {
        if (isReadable(intake)) setRows(onRecognisedRef.current(intake.evidence!.fields))
        else setError(t('scan.unreadable'))
      }
      // The fields are in the form now: the document is not kept. A failed delete is left to the server's expiry.
      await deleteIntake.mutateAsync(intake.id).catch(() => undefined)
    } catch (err) {
      setError(getErrorMessage(err, t('scan.failed')))
    }
  }

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? [])
    // Cleared, so picking the same file again reads it again.
    event.target.value = ''
    if (files.length > 0) void read(files)
  }

  const reading = createIntake.isPending
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 max-sm:pr-4">
        <Button
          type="button"
          variant="outline"
          className="h-auto min-h-11 w-full whitespace-normal"
          disabled={reading}
          data-action-exempt="ui-state"
          onClick={() => inputRef.current?.click()}
        >
          {reading ? (
            <Loader2 className="mr-2 h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
          ) : (
            <Camera className="mr-2 h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          {reading ? t('scan.reading') : t('scan.upload')}
        </Button>
        <InfoHint label={t('scan.sidesLabel')}>{t('scan.sides')}</InfoHint>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,application/pdf"
        multiple
        className="hidden"
        aria-label={t('scan.input')}
        data-testid="vehicle-scan-input"
        onChange={handleChange}
      />
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {rows && <ScanResult rows={rows} />}
    </div>
  )
}

/** "Zulassungsschein fotografieren oder hochladen"; nothing without permission or an extraction provider. */
export function VehicleScanIntake({ hidden, onRecognised }: Props & { hidden: boolean }) {
  const access = useAccess()
  const allowed = !hidden && canUploadRegistrationDocument(access)
  const availability = useRegistrationUploadAvailability(allowed)
  if (!allowed || availability.data?.available !== true) return null
  return <ScanUpload onRecognised={onRecognised} />
}
