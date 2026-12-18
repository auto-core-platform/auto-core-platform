import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useAutosignClients, useAutosignMutation, AUTOSIGN_KINDS, type AutosignConnection, type AutosignKind } from '@/api/autosign-connections'
import { useAdminSites } from '@/api/site-admin'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DialogFooter } from '@/components/ui/dialog'
import { AutosignDialogShell } from './AutosignDialogShell'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { getErrorMessage } from '@/lib/error-utils'
import { toggleValue } from './autosign-view'

const NO_TABLET = '__none__'

type Props = { connection: AutosignConnection | null; onClose: () => void }

/** Flows, site restriction, default tablet per site and the initiator shown in autosign. */
export function AutosignSetupDialog({ connection, onClose }: Props) {
  const { t } = useTranslation('settings')
  const update = useAutosignMutation<AutosignConnection>(t('autosign.toast.actionFailed'))
  const sites = useAdminSites(false, { enabled: connection !== null })
  const clients = useAutosignClients(connection?.id ?? '', connection !== null)
  const [kinds, setKinds] = React.useState<AutosignKind[]>([])
  const [siteIds, setSiteIds] = React.useState<string[]>([])
  const [tablets, setTablets] = React.useState<Record<string, string>>({})
  const [name, setName] = React.useState('')
  const [address, setAddress] = React.useState('')
  const [error, setError] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (!connection) return
    setKinds(connection.enabledKinds)
    setSiteIds(connection.siteIds)
    setTablets(connection.defaultClientIdBySite)
    setName(connection.initiatorName ?? '')
    setAddress(connection.initiatorAddress ?? '')
    setError(null)
  }, [connection])

  const visibleSites = (sites.data ?? []).filter((site) => connection && site.legal_entity_id === connection.legalEntityId)
  const tabletOptions = clients.data?.data ?? []

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!connection) return
    const allowed = siteIds.length === 0 ? visibleSites.map((site) => site.id) : siteIds
    const defaults = Object.fromEntries(Object.entries(tablets).filter(([siteId, tablet]) => tablet && allowed.includes(siteId)))
    try {
      await update.mutateAsync({
        kind: 'update',
        id: connection.id,
        payload: { enabledKinds: kinds, siteIds, defaultClientIdBySite: defaults, initiatorName: name.trim(), initiatorAddress: address.trim() },
      })
      onClose()
      toast.success(t('autosign.toast.saved'))
    } catch (mutationError) {
      setError(getErrorMessage(mutationError, t('autosign.toast.actionFailed')))
    }
  }

  return (
    <AutosignDialogShell open={connection !== null} onOpenChange={(open) => { if (!open) onClose() }} title={t('autosign.setupDialog.title')} contentClassName='max-h-[90dvh] overflow-y-auto'>
        <form onSubmit={submit} className='space-y-4'>
          <fieldset className='space-y-1'>
            <legend className='text-sm font-medium'>{t('autosign.fields.flows')}</legend>
            {AUTOSIGN_KINDS.map((kind) => (
              <div key={kind} className='flex min-h-11 items-center gap-2'>
                <Checkbox id={`autosign-setup-kind-${kind}`} checked={kinds.includes(kind)} onCheckedChange={(checked) => setKinds(toggleValue(kinds, kind, checked === true))} />
                <Label htmlFor={`autosign-setup-kind-${kind}`}>{t(`autosign.kinds.${kind}`)}</Label>
              </div>
            ))}
          </fieldset>
          <fieldset className='space-y-1'>
            <legend className='text-sm font-medium'>{t('autosign.fields.sites')}</legend>
            <p className='text-xs text-muted-foreground'>{t('autosign.setupDialog.sitesHint')}</p>
            {visibleSites.map((site) => (
              <div key={site.id} className='flex min-h-11 items-center gap-2'>
                <Checkbox id={`autosign-site-${site.id}`} checked={siteIds.includes(site.id)} onCheckedChange={(checked) => setSiteIds(toggleValue(siteIds, site.id, checked === true))} />
                <Label htmlFor={`autosign-site-${site.id}`}>{site.name}</Label>
              </div>
            ))}
          </fieldset>
          <fieldset className='space-y-2'>
            <legend className='text-sm font-medium'>{t('autosign.fields.defaultTablet')}</legend>
            {clients.isError ? <p className='text-xs text-muted-foreground'>{t('autosign.setupDialog.tabletsUnavailable')}</p> : null}
            {visibleSites.filter((site) => siteIds.length === 0 || siteIds.includes(site.id)).map((site) => (
              <div key={site.id} className='space-y-1'>
                <Label htmlFor={`autosign-tablet-${site.id}`}>{site.name}</Label>
                <Select value={tablets[site.id] ?? NO_TABLET} onValueChange={(value) => setTablets((prev) => ({ ...prev, [site.id]: value === NO_TABLET ? '' : value }))}>
                  <SelectTrigger id={`autosign-tablet-${site.id}`} className='min-h-11'><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_TABLET}>{t('autosign.setupDialog.noTablet')}</SelectItem>
                    {tabletOptions.map((tablet) => (
                      <SelectItem key={tablet.id} value={tablet.id}>{tablet.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ))}
          </fieldset>
          <div className='space-y-2'>
            <Label htmlFor='autosign-initiator-name'>{t('autosign.fields.initiatorName')}</Label>
            <Input id='autosign-initiator-name' className='min-h-11' maxLength={200} placeholder={connection?.legalEntityName} value={name} onChange={(event) => setName(event.target.value)} />
          </div>
          <div className='space-y-2'>
            <Label htmlFor='autosign-initiator-address'>{t('autosign.fields.initiatorAddress')}</Label>
            <Input id='autosign-initiator-address' className='min-h-11' maxLength={400} value={address} onChange={(event) => setAddress(event.target.value)} />
          </div>
          {error ? <p role='alert' className='text-sm text-destructive'>{error}</p> : null}
          <DialogFooter>
            <Button type='submit' className='min-h-11' disabled={update.isPending}>{t('autosign.setupDialog.submit')}</Button>
          </DialogFooter>
        </form>
    </AutosignDialogShell>
  )
}
