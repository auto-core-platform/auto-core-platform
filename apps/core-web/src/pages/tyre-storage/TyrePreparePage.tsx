import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

import { useTyrePrepareList } from '@/api/tyre-prepare'
import { TyrePrepareHeader } from '@/features/tyre-prepare/TyrePrepareHeader'
import { TyrePrepareMaybe } from '@/features/tyre-prepare/TyrePrepareMaybe'
import { TyrePrepareNotice } from '@/features/tyre-prepare/TyrePrepareNotice'
import { TyrePrepareReturns } from '@/features/tyre-prepare/TyrePrepareReturns'
import { TyrePrepareRows } from '@/features/tyre-prepare/TyrePrepareRows'
import { neededPrepareItems, prepareRowKey, shelfReturnKey, sortPrepareItems, type PrepareSort } from '@/features/tyre-prepare/tyre-prepare-model'
import { useTyrePrepareAssign } from '@/features/tyre-prepare/use-tyre-prepare-assign'
import { useTyrePrepareSelectionPalette } from '@/features/tyre-prepare/use-tyre-prepare-selection-palette'
import { useTyrePrepareToggle } from '@/features/tyre-prepare/use-tyre-prepare-toggle'
import { useTyreShelfReturn } from '@/features/tyre-prepare/use-tyre-shelf-return'
import { ensureNamespaceLoaded } from '@/lib/i18n'

export default function TyrePreparePage() {
  useEffect(() => {
    void ensureNamespaceLoaded('inventory')
  }, [])

  const [params, setParams] = useSearchParams()
  const date = params.get('date') ?? undefined
  const [sort, setSort] = useState<PrepareSort>('bin')
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const { data, isLoading, error } = useTyrePrepareList(date)
  const { toggle } = useTyrePrepareToggle(date)

  const items = useMemo(() => sortPrepareItems(data?.items ?? [], sort), [data, sort])
  const setChoice = useTyrePrepareAssign()
  const shelfReturn = useTyreShelfReturn()
  const returns = data?.returns ?? []
  useTyrePrepareSelectionPalette(
    items.find((item) => prepareRowKey(item) === selectedKey) ?? null,
    toggle,
    setChoice.assign,
    returns.find((entry) => shelfReturnKey(entry) === selectedKey) ?? null,
    shelfReturn.done,
  )
  const needed = neededPrepareItems(items)
  const rowProps = { selectedKey, onSelect: setSelectedKey, onToggle: toggle, setChoice }

  return (
    <div className="space-y-4">
      <TyrePrepareHeader
        targetDate={data?.targetDate}
        leadWorkingDays={data?.leadWorkingDays ?? 0}
        items={needed}
        sort={sort}
        onSortChange={setSort}
        onDateChange={(next) => setParams({ date: next })}
      />
      <TyrePrepareReturns
        entries={returns}
        selectedKey={selectedKey}
        onSelect={setSelectedKey}
        onDone={shelfReturn.done}
        pendingSetId={shelfReturn.pendingSetId}
      />
      <TyrePrepareNotice data={data} isLoading={isLoading} error={error} />
      {needed.length > 0 ? <TyrePrepareRows items={needed} {...rowProps} /> : null}
      <TyrePrepareMaybe items={items.filter((item) => item.maybe)} {...rowProps} />
    </div>
  )
}
