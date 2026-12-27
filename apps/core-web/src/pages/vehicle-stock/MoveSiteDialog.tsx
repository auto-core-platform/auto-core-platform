import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { useMoveVehicleSite, useVehicleMoveTargets } from '@/api/vehicle-stock-move'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { MOVE_SITE_PARAM } from '@/features/actions/vehicle-stock-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import { moveDisabledReasonKey, needsDraftConfirmation } from './move-site'

type Props = {
  vehicle: { id: string; location_id: string | null }
  open: boolean
  onOpenChange: (open: boolean) => void
}

const REASON_ID = 'move-site-reason'
const SELECT_CLASS = `${mobileNativeSelectClass} min-h-11 md:min-h-9`

function MoveSiteForm({ vehicle, onClose }: { vehicle: Props['vehicle']; onClose: () => void }) {
  const { t } = useTranslation('vehicleStock')
  const { t: tCommon } = useTranslation('common')
  const targets = useVehicleMoveTargets(vehicle.id, true)
  const move = useMoveVehicleSite(vehicle.id)
  const [siteId, setSiteId] = useState('')
  const [lotId, setLotId] = useState('')
  const sites = targets.data?.sites ?? []
  const site = sites.find((entry) => entry.id === siteId)
  const confirming = needsDraftConfirmation(move.error)
  const reasonKey = moveDisabledReasonKey(site, lotId)
  const reason = targets.data && sites.length > 0 && reasonKey ? t(reasonKey) : null

  function choose(nextSite: string, nextLot: string) {
    move.reset()
    setSiteId(nextSite)
    setLotId(nextLot)
  }

  function submit() {
    if (!site || !vehicle.location_id) return
    move.mutate(
      {
        toSiteId: site.id,
        toLocationId: lotId,
        expectedLocationId: vehicle.location_id,
        ...(confirming ? { moveDraftSales: true } : {}),
      },
      {
        onSuccess: () => {
          toast.success(t('moveSite.done'), {
            description: confirming ? t('moveSite.invoiceAt', { site: site.name }) : undefined,
          })
          onClose()
        },
      },
    )
  }

  return (
    <>
      <div className="grid gap-4 py-2">
        {targets.isError ? (
          <p role="alert" className="text-sm text-destructive">{t('moveSite.loadFailed')}</p>
        ) : null}
        {targets.data && sites.length === 0 ? <p className="text-sm">{t('moveSite.noSites')}</p> : null}
        {sites.length > 0 ? (
          <>
            <div className="grid gap-2">
              <Label htmlFor="move-site-target" className={REQUIRED_LABEL_CLASS}>{t('moveSite.site')}</Label>
              <select
                id="move-site-target"
                aria-required="true"
                className={SELECT_CLASS}
                value={siteId}
                onChange={(event) => choose(event.target.value, '')}
              >
                <option value="">{t('moveSite.choose')}</option>
                {sites.map((entry) => (
                  <option key={entry.id} value={entry.id}>{entry.name}</option>
                ))}
              </select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="move-site-lot" className={REQUIRED_LABEL_CLASS}>{t('moveSite.lot')}</Label>
              <select
                id="move-site-lot"
                aria-required="true"
                className={SELECT_CLASS}
                disabled={!site}
                value={lotId}
                onChange={(event) => choose(siteId, event.target.value)}
              >
                <option value="">{t('moveSite.choose')}</option>
                {(site?.lots ?? []).map((lot) => (
                  <option key={lot.id} value={lot.id}>{lot.name}</option>
                ))}
              </select>
            </div>
          </>
        ) : null}
        {move.error ? (
          <p role="alert" className={confirming ? 'text-sm' : 'text-sm text-destructive'}>
            {getErrorMessage(move.error, t('moveSite.failed'))}
          </p>
        ) : null}
      </div>
      <DialogFooter>
        <Button variant="outline" className="max-sm:min-h-11" onClick={onClose}>
          {tCommon('actions.cancel')}
        </Button>
        <div className="grid gap-1">
          <Button
            className="max-sm:min-h-11"
            disabled={!site || !lotId || move.isPending}
            aria-describedby={disabledReasonDescribedBy(REASON_ID, reason)}
            data-action-id="vehicleStock.moveSite"
            onClick={submit}
          >
            {confirming ? t('moveSite.submitWithDraft') : t('moveSite.submit')}
          </Button>
          <DisabledReason id={REASON_ID} reason={reason} />
        </div>
      </DialogFooter>
    </>
  )
}

export function MoveSiteDialog({ vehicle, open, onOpenChange }: Props) {
  const { t } = useTranslation('vehicleStock')
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('moveSite.title')}</DialogTitle>
        </DialogHeader>
        {/* Mounted per opening, so a new attempt starts empty. */}
        <MoveSiteForm vehicle={vehicle} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}

/** Opens the dialog from `?move=1` (page button and Cmd+K). */
export function MoveSiteHost({ vehicle }: { vehicle: Props['vehicle'] }) {
  const [searchParams, setSearchParams] = useSearchParams()
  return (
    <MoveSiteDialog
      vehicle={vehicle}
      open={searchParams.has(MOVE_SITE_PARAM)}
      onOpenChange={(open) => {
        if (open) return
        const next = new URLSearchParams(searchParams)
        next.delete(MOVE_SITE_PARAM)
        setSearchParams(next, { replace: true })
      }}
    />
  )
}
