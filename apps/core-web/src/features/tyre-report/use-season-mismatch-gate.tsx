import { useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import type { components } from '@/api/generated/openapi'
import { otherSeasonWheels } from './wheel-season'
import type { Payload } from './tyre-measurement-payload'

type Recorded = components['schemas']['TyreMeasurementResponseDto']
type Answer = 'keep' | 'set'

/**
 * The form gives every wheel the set's season. A wheel that was recorded with another one is asked about before the
 * save: keep its season, or store it with the set's.
 */
export function useSeasonMismatchGate(form: RefObject<HTMLFormElement | null>, recorded: Recorded | null | undefined) {
  const { t } = useTranslation(['workshop', 'common'])
  const answer = useRef<Answer | null>(null)
  const [asked, setAsked] = useState<{ wheels: ReturnType<typeof otherSeasonWheels>; season: Payload['wheels'][number]['season'] } | null>(null)

  /** The body to save, or null while the question is open. */
  const resolve = (payload: Payload): Payload | null => {
    const given = answer.current
    answer.current = null
    const season = payload.wheels[0]?.season
    // A wheel that is not saved this time (two-wheel sets) is not asked about.
    const saved = new Set(payload.wheels.map((wheel) => wheel.position))
    const wheels = season ? otherSeasonWheels(recorded?.wheels.filter((wheel) => saved.has(wheel.position)), season) : []
    if (!season || wheels.length === 0) return payload
    if (!given) {
      setAsked({ wheels, season })
      return null
    }
    if (given === 'set') return payload
    const kept = new Map(wheels.map((wheel) => [wheel.position, wheel.season]))
    return { ...payload, wheels: payload.wheels.map((wheel) => ({ ...wheel, season: kept.get(wheel.position) ?? wheel.season })) }
  }

  const choose = (choice: Answer) => {
    answer.current = choice
    form.current?.requestSubmit()
  }

  const dialog = asked && (
    <AlertDialog open onOpenChange={(open) => { if (!open) setAsked(null) }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('workshop:tyreReport.seasonMismatch.title')}</AlertDialogTitle>
          <AlertDialogDescription>
            {asked.wheels.map((wheel) => `${t(`workshop:tyreReport.positions.${wheel.position}`)}: ${t(`workshop:tyreReport.seasons.${wheel.season}`)}`).join(' · ')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-2 sm:space-x-0">
          <AlertDialogCancel className="min-h-11">{t('common:actions.cancel')}</AlertDialogCancel>
          <AlertDialogAction className="min-h-11" onClick={() => choose('set')}>
            {t('workshop:tyreReport.seasonMismatch.useSet', { season: t(`workshop:tyreReport.seasons.${asked.season}`) })}
          </AlertDialogAction>
          <AlertDialogAction className="min-h-11" onClick={() => choose('keep')}>
            {t('workshop:tyreReport.seasonMismatch.keep')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )

  return { resolve, dialog }
}
