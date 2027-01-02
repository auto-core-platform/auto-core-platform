import { useTranslation } from 'react-i18next'
import type { PublicDistanceContractTerms, PublicWithdrawalTexts } from '@/api/public-estimate-approvals'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'

const SECTIONS = ['information', 'instruction', 'modelForm'] as const

function Texts({ texts, lang }: { texts: PublicWithdrawalTexts; lang: 'de' | 'en' }) {
  const { t } = useTranslation('workshop')
  return (
    <>
      {SECTIONS.map((section) => (
        <div key={section} className='space-y-2'>
          <h3 className='font-semibold'>{t(`publicEstimateApproval.withdrawal.${section}`)}</h3>
          <div className='space-y-2' lang={lang}>
            {texts[section].map((paragraph, index) => (
              <p key={`${index}-${paragraph.slice(0, 16)}`} className='whitespace-pre-line break-words'>
                {paragraph}
              </p>
            ))}
          </div>
        </div>
      ))}
    </>
  )
}

/**
 * What a private customer reads before ordering from afar (AUT-4239): shown in full above the order button, never
 * behind a hint. The box below is voluntary and never blocks the order.
 */
export function PublicEstimateDistanceTerms({
  terms,
  earlyStart,
  disabled,
  onEarlyStart,
}: {
  terms: PublicDistanceContractTerms
  earlyStart: boolean
  disabled: boolean
  onEarlyStart: (checked: boolean) => void
}) {
  const { t, i18n } = useTranslation('workshop')
  const wantsEnglish = i18n.language === 'en'
  const english = wantsEnglish ? terms.en : null
  return (
    <div className='space-y-3'>
      <div className='space-y-3 rounded-md border bg-white p-3 text-sm' data-testid='distance-terms'>
        {wantsEnglish && !english && <p>{t('publicEstimateApproval.englishUnavailable')}</p>}
        <Texts texts={english ?? terms.de} lang={english ? 'en' : 'de'} />
        {english && (
          <details>
            <summary className='flex min-h-11 cursor-pointer items-center underline'>
              {t('publicEstimateApproval.showGermanOriginal')}
            </summary>
            <div className='space-y-3'>
              <Texts texts={terms.de} lang='de' />
            </div>
          </details>
        )}
      </div>
      <div className='space-y-1'>
        <Label
          htmlFor='approval-early-start'
          className='flex min-h-11 cursor-pointer items-center gap-3 rounded-md border px-3 py-2 font-normal leading-snug'
        >
          <Checkbox
            id='approval-early-start'
            checked={earlyStart}
            disabled={disabled}
            aria-describedby='approval-early-start-hint'
            onCheckedChange={(value) => onEarlyStart(value === true)}
          />
          <span className='break-words' lang={english ? 'en' : 'de'}>
            {(english ?? terms.de).earlyStartConsent}
          </span>
        </Label>
        <p id='approval-early-start-hint' className='text-sm text-muted-foreground'>
          {t('publicEstimateApproval.withdrawal.voluntary')}
        </p>
      </div>
    </div>
  )
}
