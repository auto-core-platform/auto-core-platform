import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useArrivalCandidates, type ArrivalCandidate } from '@/api/vehicle-arrival'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { scanVin } from './scan-vin'

/** Choose the car: type or scan the VIN, or tap one of the cars not checked yet. */
export function ArrivalVehiclePicker({ onChoose }: { onChoose: (vehicle: ArrivalCandidate) => void }) {
  const { t } = useTranslation('vehicleStock')
  const [search, setSearch] = useState('')
  const [scanFailed, setScanFailed] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const { data, isLoading, error } = useArrivalCandidates(search.trim())

  async function handleScan(file: File | undefined) {
    if (!file) return
    setScanFailed(false)
    const vin = await scanVin(file).catch(() => null)
    if (vin) setSearch(vin)
    else setScanFailed(true)
  }

  return (
    <section className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="arrival-vin">{t('arrival.search')}</Label>
        <Input
          id="arrival-vin"
          className="min-h-11"
          value={search}
          autoCapitalize="characters"
          onChange={(event) => setSearch(event.target.value)}
        />
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          aria-label={t('arrival.scan')}
          onChange={(event) => {
            void handleScan(event.target.files?.[0])
            event.target.value = ''
          }}
        />
        <Button
          type="button"
          variant="outline"
          className="min-h-11 w-full"
          data-action-exempt="ui-state"
          onClick={() => fileRef.current?.click()}
        >
          {t('arrival.scan')}
        </Button>
        {scanFailed && (
          <p role="alert" className="text-sm text-destructive">
            {t('arrival.scanFailed')}
          </p>
        )}
      </div>
      {error ? (
        <p role="alert">{t('arrival.loadFailed')}</p>
      ) : data?.length === 0 ? (
        <p className="text-muted-foreground">{t('arrival.noCars')}</p>
      ) : (
        <ul className="space-y-2" aria-busy={isLoading}>
          {data?.map((vehicle) => (
            <li key={vehicle.id}>
              <Button
                type="button"
                variant="outline"
                className="h-auto min-h-11 w-full flex-col items-start py-2 text-left"
                data-action-exempt="ui-state"
                onClick={() => onChoose(vehicle)}
              >
                <span>{`${vehicle.make} ${vehicle.model}`}</span>
                <span className="text-sm text-muted-foreground">{vehicle.vin ?? vehicle.plate}</span>
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
