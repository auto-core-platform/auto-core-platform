import { useTranslation } from 'react-i18next'

import { useTyreSetsElsewhere, type TyreSetsElsewhere, type TyreSetsElsewhereParams } from '@/api/tyre-storage-elsewhere'

import { elsewhereSetLabel } from './tyre-set-elsewhere-label'

function ElsewhereMatches({ result }: { result: TyreSetsElsewhere }) {
  const { t } = useTranslation(['inventory', 'enums'])
  const [first] = result.data
  // Count and rows are two reads: a set changed in between can leave the list empty.
  if (result.total === 1 && first) {
    return <p>{t('tyreStorage.elsewhere.single', { site: first.siteName, set: elsewhereSetLabel(first) })}</p>
  }
  const hidden = result.total - result.data.length
  return (
    <>
      <p>{t('tyreStorage.elsewhere.many', { count: result.total })}</p>
      <ul>
        {result.data.map((row) => (
          <li key={row.id} className="break-words">
            {row.siteName}: {elsewhereSetLabel(row)}
          </li>
        ))}
      </ul>
      {hidden > 0 ? <p>{t('tyreStorage.elsewhere.more', { count: hidden })}</p> : null}
    </>
  )
}

/** Under an empty search: the matches that lie at another site (AUT-4189). Silent when there are none. */
export function TyreSetsElsewhereHint({ params }: { params: TyreSetsElsewhereParams | null }) {
  const { t } = useTranslation('inventory')
  const { data } = useTyreSetsElsewhere(params)
  if (!params || !data?.total) return null

  return (
    <div role="status" className="space-y-1 rounded-md border bg-muted/40 p-3 text-sm" data-testid="tyre-sets-elsewhere">
      <p className="font-medium">{t('tyreStorage.elsewhere.noneHere', { site: data.activeSiteName })}</p>
      <ElsewhereMatches result={data} />
    </div>
  )
}
