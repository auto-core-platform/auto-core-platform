import { useMemo, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Bookmark } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { TooltipHint } from '@/components/ui/tooltip'
import { useActionAccess } from '@/features/actions/use-action-access'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createSaveCurrentViewAction } from '@/features/actions/page-control-actions'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { useStableRun } from '@/features/actions/use-stable-run'
import { useSavedViews } from '@/features/saved-views/SavedViewsProvider'

type SaveCurrentViewButtonProps = {
  title: string
  getHref?: () => string
}

export function SaveCurrentViewButton({ title, getHref }: SaveCurrentViewButtonProps) {
  const { t } = useTranslation('common')
  const location = useLocation()
  const { addSavedView, isOfflineError } = useSavedViews()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState(() => t('savedViews.defaultName', { title }))
  const access = useActionAccess()
  const action = useMemo(() => createSaveCurrentViewAction(t), [t])
  const definitions = useMemo(() => [action], [action])
  const record = useMemo(() => ({ id: title, enabled: !isOfflineError }), [title, isOfflineError])
  const run = useStableRun(() => {
    setName(t('savedViews.defaultName', { title }))
    setOpen(true)
  })
  const runContext = useMemo(() => ({ run }), [run])
  usePublishPageActions(definitions, record, runContext, access)

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    const normalizedName = name.trim()
    if (!normalizedName) return

    const href = getHref?.() ?? `${location.pathname}${location.search}`
    const result = await addSavedView({ name: normalizedName, href })
    if (result.created) {
      toast.success(t('savedViews.added'))
      setOpen(false)
      return
    }
    if (result.reason === 'duplicate') {
      toast.message(t('savedViews.duplicate'))
      return
    }
    if (result.reason === 'limit') {
      toast.error(t('savedViews.limitReached'))
      return
    }
    toast.error(t('savedViews.failed'))
  }

  return (
    <div className="flex items-center gap-2">
      {isOfflineError ? (
        <span role="status" className="sr-only">
          {t('savedViews.offlineError')}
        </span>
      ) : null}
      <Dialog open={open} onOpenChange={setOpen}>
        <TooltipHint hint={isOfflineError ? t('savedViews.offlineError') : t('savedViews.saveHint')}>
          <span className="inline-flex">
            <RegistryActionButton
              action={action}
              record={record}
              runContext={runContext}
              access={access}
              icon={Bookmark}
              iconClassName="mr-0"
              labelClassName="max-md:sr-only"
              size="sm"
              className="gap-2 max-md:size-11 max-md:px-0"
              aria-label={t('savedViews.saveAria', { title })}
            />
          </span>
        </TooltipHint>
      <DialogContent className="sm:max-w-[425px]" aria-describedby={undefined}>
        <form onSubmit={handleSave}>
          <DialogHeader>
            <DialogTitle>{t('savedViews.title')}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid grid-cols-4 items-center gap-4">
              <Label htmlFor="name" className="text-right">
                {t('savedViews.nameLabel')}
              </Label>
              <Input
                id="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="col-span-3"
              />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              {t('actions.cancel')}
            </Button>
            <Button type="submit">{t('actions.save')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    </div>
  )
}
