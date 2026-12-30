import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { useDunningBlock, useSaveDunningBlock, type DunningBlock, type DunningSubject } from '@/api/dunning'
import { useSideButton } from '@/components/document/use-side-button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createDunningActions } from '@/features/actions/dunning-actions'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { useStableRun } from '@/features/actions/use-stable-run'
import { getErrorMessage } from '@/lib/error-utils'
import { formatIsoDateOnly } from '@/lib/format'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { BlockDialog } from './block-dialog'
import { DunningNoticeList } from './notice-list'
import { useDunningVisible } from './use-dunning-visible'

function BlockState({ block }: { block: DunningBlock }) {
  const { t } = useTranslation('finance')
  if (!block.blocked) return <p className='text-sm text-muted-foreground'>{t('dunning.block.none')}</p>
  return (
    <div className='flex flex-wrap items-center gap-2 text-sm'>
      <Badge variant='destructive'>{t('dunning.block.active')}</Badge>
      {block.reason ? <span>{t(`dunning.block.reasons.${block.reason}`)}</span> : null}
      {block.blockUntil ? (
        <span className='text-muted-foreground'>
          {t('dunning.block.untilDate', { date: formatIsoDateOnly(block.blockUntil) })}
        </span>
      ) : null}
    </div>
  )
}

/** Set and remove of the block: the dialog state, the request, and the Cmd+K entry of the one that applies. */
function useBlockActions(subject: DunningSubject, blocked: boolean) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const save = useSaveDunningBlock(subject)
  const [editing, setEditing] = useState(false)
  const actions = useMemo(() => createDunningActions(t), [t])
  const action = blocked ? actions.clearBlock : actions.setBlock
  const definitions = useMemo(() => [action], [action])

  const clear = async () => {
    try {
      await save.mutateAsync(null)
      toast.success(t('dunning.block.cleared'))
    } catch (error) {
      toast.error(getErrorMessage(error, t('dunning.block.saveFailed')))
    }
  }
  const openBlock = useStableRun(() => setEditing(true))
  const clearBlock = useStableRun(() => void clear())
  const context = useMemo(() => ({ openBlock, clearBlock }), [openBlock, clearBlock])
  const record = useMemo(() => ({}), [])
  usePublishPageActions(definitions, record, context, access)

  return {
    button: { action, record, runContext: context, access, loading: save.isPending },
    editing,
    close: () => setEditing(false),
  }
}

/** The block of the record with its set or remove button. */
function BlockControl({ subject }: { subject: DunningSubject }) {
  const { t } = useTranslation('finance')
  const block = useDunningBlock(subject, true)
  const { isSide, button: sideButton } = useSideButton()
  const { button, editing, close } = useBlockActions(subject, block.data?.blocked === true)

  if (block.isPending) return <Skeleton className='h-5 w-40' />
  if (block.isError) {
    return (
      <p role='alert' className='text-sm'>
        {getErrorMessage(block.error, t('dunning.block.loadFailed'))}
      </p>
    )
  }
  return (
    <div className={cn('flex gap-2', isSide ? 'flex-col items-start' : 'flex-wrap items-center justify-between')}>
      <BlockState block={block.data} />
      <RegistryActionButton {...sideButton} variant='outline' {...button} />
      {editing ? <BlockDialog subject={subject} onClose={close} /> : null}
    </div>
  )
}

function DunningCard({ subject }: { subject: DunningSubject }) {
  const { t } = useTranslation('finance')
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])
  return (
    <Card data-testid='dunning-card'>
      <CardHeader>
        <CardTitle>{t('dunning.history')}</CardTitle>
      </CardHeader>
      <CardContent className='space-y-4'>
        <BlockControl subject={subject} />
        <DunningNoticeList subject={subject} />
      </CardContent>
    </Card>
  )
}

/** Block and dunning history of an invoice or customer; nothing while dunning is off for the tenant. */
export function DunningRecordSection({ kind, id }: DunningSubject) {
  const visible = useDunningVisible()
  if (!visible) return null
  return <DunningCard subject={{ kind, id }} />
}

/** A draft cannot be dunned or blocked yet. */
export function InvoiceDunningSection({ invoice }: { invoice: { id: string; status: string } }) {
  return invoice.status === 'DRAFT' ? null : <DunningRecordSection kind='invoice' id={invoice.id} />
}
