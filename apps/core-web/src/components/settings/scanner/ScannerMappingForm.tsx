import * as React from 'react'
import { useTranslation } from 'react-i18next'

import { useAddScannerMapping, type ScannerInstallation, type ScannerOptions } from '@/api/scanner-integrations'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { getErrorMessage } from '@/lib/error-utils'

const NONE = '__none__'

type LocationPickerProps = {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  locations: ScannerOptions['locations']
  /** Hint with its accessible name, shown next to the label. */
  hint?: { label: string; text: string }
}

function LocationPicker({ id, label, value, onChange, locations, hint }: LocationPickerProps) {
  const { t } = useTranslation('settings')
  return (
    <div className='space-y-1'>
      <div className='flex items-center gap-1'>
        <Label htmlFor={id}>{label}</Label>
        {hint ? <InfoHint label={hint.label}>{hint.text}</InfoHint> : null}
      </div>
      <Select value={value || NONE} onValueChange={(next) => onChange(next === NONE ? '' : next)}>
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>{t('scanner.mappings.none')}</SelectItem>
          {locations.map((location) => (
            <SelectItem key={location.id} value={location.id}>{`${location.code} · ${location.name}`}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

type ScannerMappingFormProps = { integrationId: string; installation: ScannerInstallation; options: ScannerOptions | undefined }

/** Storage code to site, optional warehouse root and optional receiving bin. The server checks they match the site. */
export function ScannerMappingForm({ integrationId, installation, options }: ScannerMappingFormProps) {
  const { t } = useTranslation('settings')
  const add = useAddScannerMapping()
  const [storageCode, setStorageCode] = React.useState('')
  const [siteId, setSiteId] = React.useState('')
  const [warehouseId, setWarehouseId] = React.useState('')
  const [binId, setBinId] = React.useState('')
  const [error, setError] = React.useState<string | null>(null)
  const prefix = `scanner-${installation.id}`
  const locations = options?.locations ?? []

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!storageCode.trim() || !siteId) {
      setError(t('scanner.mappings.siteRequired'))
      return
    }
    setError(null)
    try {
      await add.mutateAsync({
        id: integrationId,
        installationRowId: installation.id,
        payload: {
          storageCode: storageCode.trim(),
          siteId,
          ...(warehouseId ? { warehouseLocationId: warehouseId } : {}),
          ...(binId ? { receivingBinId: binId } : {}),
        },
      })
      setStorageCode('')
      setWarehouseId('')
      setBinId('')
    } catch (mutationError) {
      setError(getErrorMessage(mutationError, t('scanner.toast.actionFailed')))
    }
  }

  return (
    <form onSubmit={submit} className='grid gap-3 sm:grid-cols-2'>
      <div className='space-y-1'>
        <Label htmlFor={`${prefix}-code`}>{t('scanner.mappings.storageCode')}</Label>
        <Input id={`${prefix}-code`} className='min-h-11' value={storageCode} maxLength={120} onChange={(event) => setStorageCode(event.target.value)} />
      </div>
      <div className='space-y-1'>
        <Label htmlFor={`${prefix}-site`}>{t('scanner.mappings.site')}</Label>
        <Select value={siteId} onValueChange={(next) => { setSiteId(next); setWarehouseId(''); setBinId('') }}>
          <SelectTrigger id={`${prefix}-site`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(options?.sites ?? []).map((site) => (
              <SelectItem key={site.id} value={site.id}>{site.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <LocationPicker
        id={`${prefix}-warehouse`}
        label={t('scanner.mappings.warehouse')}
        value={warehouseId}
        onChange={setWarehouseId}
        locations={locations.filter((location) => location.type === 'warehouse' && location.siteId === siteId)}
      />
      <LocationPicker
        id={`${prefix}-bin`}
        label={t('scanner.mappings.receivingBin')}
        hint={{ label: t('scanner.mappings.receivingBinInfoLabel'), text: t('scanner.mappings.receivingBinInfo') }}
        value={binId}
        onChange={setBinId}
        locations={locations.filter((location) => location.type === 'bin' && location.siteId === siteId)}
      />
      {error ? <p role='alert' className='text-sm text-destructive sm:col-span-2'>{error}</p> : null}
      <Button type='submit' className='min-h-11 sm:col-span-2 sm:justify-self-start' disabled={add.isPending}>{t('scanner.mappings.add')}</Button>
    </form>
  )
}
