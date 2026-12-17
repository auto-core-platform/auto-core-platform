import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  useCreateSite,
  useLegalEntities,
  useUpdateSite,
  type AdminSiteRecord,
} from '@/api/site-admin'
import {
  emptySiteForm,
  siteToForm,
  toCreatePayload,
  toUpdatePayload,
  type SiteFormState,
} from '@/components/settings/site-form'
import { getFieldIssueMessage, normalizeApiError } from '@/api/api-error'
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'

const SITE_CODE_TAKEN = 'SITE_CODE_TAKEN'

/** Text for a rejected site code (`field_issues` of the 400), empty when the answer does not name the code. */
function siteCodeIssueMessage(error: unknown): string {
  const normalized = normalizeApiError(error)
  const issue = normalized?.violations.find((violation) => violation.field === 'code' && violation.code)
  return issue?.code ? getFieldIssueMessage(issue.code, normalized?.params) : ''
}

/** State and actions of the create/edit dialog and the (de)activation of a site. */
export function useSiteEditor(onCreated: (site: AdminSiteRecord) => void) {
  const { t } = useTranslation('settings')
  const { data: legalEntities } = useLegalEntities()
  const createSite = useCreateSite()
  const updateSite = useUpdateSite()
  const [mode, setMode] = React.useState<'create' | 'edit' | null>(null)
  const [editId, setEditId] = React.useState<string | null>(null)
  const [form, setForm] = React.useState<SiteFormState>(emptySiteForm())
  const [codeError, setCodeError] = React.useState<string | null>(null)

  const activeEntities = React.useMemo(
    () => (legalEntities ?? []).filter((entity) => entity.is_active),
    [legalEntities],
  )

  const openCreate = () => {
    // The last legal entity of the list is the most recently added one.
    const latest = activeEntities[activeEntities.length - 1]
    setForm(emptySiteForm(latest?.id ?? '', latest?.country_iso ?? 'AT'))
    setCodeError(null)
    setEditId(null)
    setMode('create')
  }

  const openEdit = (site: AdminSiteRecord) => {
    setForm(siteToForm(site))
    setCodeError(null)
    setEditId(site.id)
    setMode('edit')
  }

  const close = () => setMode(null)

  const submit = async () => {
    try {
      if (mode === 'edit' && editId) {
        await updateSite.mutateAsync(toUpdatePayload(editId, form))
        toast.success(t('sites.toast.updated'))
      } else {
        const created = await createSite.mutateAsync(toCreatePayload(form))
        toast.success(t('sites.toast.created'))
        onCreated(created)
      }
      close()
    } catch (error) {
      if (getErrorCode(error) === SITE_CODE_TAKEN) {
        setCodeError(getErrorMessage(error, t('sites.toast.codeTaken')))
        return
      }
      const codeIssue = siteCodeIssueMessage(error)
      if (codeIssue) {
        setCodeError(codeIssue)
        return
      }
      toast.error(getErrorMessage(error, t(mode === 'edit' ? 'sites.toast.updateFailed' : 'sites.toast.createFailed')))
    }
  }

  const setActive = async (site: AdminSiteRecord, isActive: boolean) => {
    try {
      await updateSite.mutateAsync({ id: site.id, isActive })
      toast.success(t(isActive ? 'sites.toast.reactivated' : 'sites.toast.deactivated'))
    } catch (error) {
      toast.error(getErrorMessage(error, t('sites.toast.deactivateFailed')))
    }
  }

  return {
    mode,
    form,
    setForm: (next: SiteFormState) => {
      setCodeError(null)
      setForm(next)
    },
    codeError,
    legalEntities: activeEntities,
    isPending: createSite.isPending || updateSite.isPending,
    openCreate,
    openEdit,
    close,
    submit,
    setActive,
  }
}
