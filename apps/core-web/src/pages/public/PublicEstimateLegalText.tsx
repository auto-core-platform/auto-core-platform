import { useTranslation } from 'react-i18next'
import type { PublicEstimateView } from '@/api/public-estimate-approvals'

function Paragraphs({ paragraphs, lang }: { paragraphs: string[]; lang: 'de' | 'en' }) {
  return (
    <div className='space-y-2' lang={lang}>
      {paragraphs.map((paragraph, index) => (
        <p key={`${index}-${paragraph.slice(0, 16)}`} className='break-words'>
          {paragraph}
        </p>
      ))}
    </div>
  )
}

/**
 * The legal notices the customer confirms (AUT-3884). In English the frozen translation is shown with the
 * German original one tap away; estimates sent without a translation show German and say so.
 */
export function PublicEstimateLegalText({ view }: { view: PublicEstimateView }) {
  const { t, i18n } = useTranslation('workshop')
  const german = view.legal.paragraphs
  const english = i18n.language === 'en' ? view.legal_en?.paragraphs : undefined
  return (
    <div className='space-y-2 rounded-md border bg-white p-3 text-sm' data-testid='legal-paragraphs'>
      {i18n.language === 'en' && !english && <p>{t('publicEstimateApproval.englishUnavailable')}</p>}
      <Paragraphs paragraphs={english ?? german} lang={english ? 'en' : 'de'} />
      {english && (
        <details>
          <summary className='flex min-h-11 cursor-pointer items-center underline'>
            {t('publicEstimateApproval.showGermanOriginal')}
          </summary>
          <Paragraphs paragraphs={german} lang='de' />
        </details>
      )}
    </div>
  )
}
