import { useCallback, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { useSetActiveSite, type MeSite } from '@/api/sites'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { CapacityPlanSwitchContext } from '@/features/workshop/capacity/capacity-plan-switch'
import { getErrorMessage } from '@/lib/error-utils'

const REASON_ID = 'capacity-plan-switch-reason'

type PlanRequest = { site: MeSite; href: string }

/** "Planen" in the view of another site asks first, then switches the active site and opens that planner link. */
export function CapacityPlanSwitchProvider({ viewSite, children }: { viewSite: MeSite | undefined; children: ReactNode }) {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const plannerHref = useRef<string | null>(null)
  const setActiveSite = useSetActiveSite({
    beforeRescope: () => {
      if (plannerHref.current) navigate(plannerHref.current)
    },
  })
  // The site is kept with the request: the view site is gone as soon as it has become the active one.
  const [request, setRequest] = useState<PlanRequest | null>(null)
  const ask = useCallback(
    (href: string) => {
      if (viewSite) setRequest({ site: viewSite, href })
    },
    [viewSite],
  )

  const confirm = ({ site, href }: PlanRequest) => {
    plannerHref.current = href
    setActiveSite
      .mutateAsync(site.id)
      .then(() => setRequest(null))
      .catch((error: unknown) => toast.error(getErrorMessage(error, t('capacity.switchAndPlan.failed'))))
  }
  const pendingReason = setActiveSite.isPending ? t('capacity.switchAndPlan.pending') : null

  return (
    <CapacityPlanSwitchContext.Provider value={viewSite ? ask : null}>
      {children}
      <AlertDialog open={request !== null} onOpenChange={(open) => !open && setRequest(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('capacity.switchAndPlan.title', { site: request?.site.name ?? '' })}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('capacity.switchAndPlan.message', { site: request?.site.name ?? '' })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="max-sm:gap-2">
            <AlertDialogCancel className="max-sm:min-h-11" disabled={setActiveSite.isPending}>
              {t('capacity.switchAndPlan.cancel')}
            </AlertDialogCancel>
            <div className="flex flex-col gap-1">
              <Button
                className="max-sm:min-h-11"
                disabled={setActiveSite.isPending}
                aria-describedby={disabledReasonDescribedBy(REASON_ID, pendingReason)}
                onClick={() => request && confirm(request)}
              >
                {t('capacity.switchAndPlan.confirm')}
              </Button>
              <DisabledReason id={REASON_ID} reason={pendingReason} />
            </div>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </CapacityPlanSwitchContext.Provider>
  )
}
