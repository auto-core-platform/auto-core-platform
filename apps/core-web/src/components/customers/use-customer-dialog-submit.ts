import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import type { UseFormSetError } from 'react-hook-form'

import { useCreateCustomer, useUpdateCustomer } from '@/api/customers'
import type { Customer } from '@/api/types'
import { useSubmitOnce } from '@/features/interaction/use-submit-once'
import { toastSuccessWithOpen } from '@/lib/toast-actions'
import { parseEmailTakenCustomer, type ExistingCustomerRef } from '@/pages/customers/customer-email-taken'
import { buildCustomerPayload, markRefusedFields } from './customer-submit'

type Options = {
    customer?: Customer
    isOpen: boolean
    /** List create: hands the payload over (once per opening) and the caller shows a pending row. */
    onCreate?: (payload: Partial<Customer>) => void
    fieldNames: readonly string[]
    setError: UseFormSetError<Partial<Customer>>
    /** Closes the dialog and clears the form. */
    finish: () => void
}

/** `open`: wait for the server, then land on the new customer; on a refusal the dialog stays with all input. */
export type CustomerSubmitMode = 'create' | 'open'

/** Submit flow of the customer dialog: edit and create wait for the server, list create goes behind a pending row. */
export function useCustomerDialogSubmit({ customer, isOpen, onCreate, fieldNames, setError, finish }: Options) {
    const { t } = useTranslation('customers')
    const navigate = useNavigate()
    const createMutation = useCreateCustomer()
    const updateMutation = useUpdateCustomer()
    const claimSubmit = useSubmitOnce(isOpen)
    const openInFlight = useRef(false)
    const [existingCustomer, setExistingCustomer] = useState<ExistingCustomerRef | null>(null)

    const save = async (payload: Partial<Customer>, openAfter: boolean) => {
        if (customer) {
            await updateMutation.mutateAsync({ id: customer.id, data: payload })
            toast.success(t('dialog.updated'))
            return
        }
        const created = await createMutation.mutateAsync(payload)
        if (openAfter) {
            toast.success(t('dialog.created'))
            return created.id
        }
        toastSuccessWithOpen(t('dialog.created'), () => navigate(`/customers/${created.id}`))
    }

    const saveAndFinish = async (payload: Partial<Customer>, mode: CustomerSubmitMode) => {
        setExistingCustomer(null)
        try {
            const openId = await save(payload, mode === 'open')
            finish()
            // After finish: closing the dialog rewrites the URL, so the navigation has to come last.
            if (openId) navigate(`/customers/${openId}`)
        } catch (error) {
            // A refused field is marked on the field itself; the toast then only points at it.
            setExistingCustomer(parseEmailTakenCustomer(error))
            const marked = markRefusedFields(error, fieldNames, setError, t)
            toast.error(t(marked > 0 ? 'dialog.checkFields' : 'dialog.saveFailed'))
        }
    }

    const submitWith = (mode: CustomerSubmitMode) => async (formData: Partial<Customer>) => {
        const payload = buildCustomerPayload(formData, customer)
        if (!customer && onCreate && mode === 'create') {
            if (claimSubmit()) {
                onCreate(payload)
                finish()
            }
            return
        }
        // A held Enter must not send a second create before isPending has disabled the buttons.
        if (mode === 'open' && openInFlight.current) return
        openInFlight.current = mode === 'open'
        await saveAndFinish(payload, mode)
        openInFlight.current = false
    }

    return {
        onSubmit: submitWith('create'),
        onSubmitDefault: onCreate && !customer ? submitWith('open') : submitWith('create'),
        existingCustomer,
        isPending: createMutation.isPending || updateMutation.isPending,
    }
}
