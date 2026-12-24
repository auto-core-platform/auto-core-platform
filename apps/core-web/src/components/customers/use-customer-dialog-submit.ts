import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import type { UseFormSetError } from 'react-hook-form'

import { useCreateCustomer, useUpdateCustomer } from '@/api/customers'
import type { Customer } from '@/api/types'
import { toastSuccessWithOpen } from '@/lib/toast-actions'
import { parseEmailTakenCustomer, type ExistingCustomerRef } from '@/pages/customers/customer-email-taken'
import { getErrorMessage } from '@/api/api-error'
import { buildCustomerPayload, markRefusedFields, withoutPaymentTerms } from './customer-submit'
import { useCanEditPaymentTerms } from './use-can-edit-payment-terms'
import { useCustomerDuplicateGuard } from './use-customer-duplicate-guard'

type Options = {
    customer?: Customer
    /** List create: "Anlegen und öffnen" is the Enter default next to "Anlegen". */
    withOpen?: boolean
    fieldNames: readonly string[]
    setError: UseFormSetError<Partial<Customer>>
    /** Closes the dialog and clears the form. */
    finish: () => void
}

/** `open`: wait for the server, then land on the new customer; on a refusal the dialog stays with all input. */
export type CustomerSubmitMode = 'create' | 'open'

/** Submit flow of the customer dialog: edit and both create buttons wait for the server; a refusal keeps the dialog and all input. */
export function useCustomerDialogSubmit({ customer, withOpen, fieldNames, setError, finish }: Options) {
    const { t } = useTranslation('customers')
    const navigate = useNavigate()
    const createMutation = useCreateCustomer()
    const updateMutation = useUpdateCustomer()
    const canEditPaymentTerms = useCanEditPaymentTerms()
    const inFlight = useRef(false)
    const [failure, setFailure] = useState<string | null>(null)
    const [existingCustomer, setExistingCustomer] = useState<ExistingCustomerRef | null>(null)

    const duplicates = useCustomerDuplicateGuard<CustomerSubmitMode>()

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

    const saveAndFinish = async (payload: Partial<Customer>, mode: CustomerSubmitMode, anyway: boolean) => {
        setExistingCustomer(null)
        setFailure(null)
        if (anyway || customer) duplicates.clear()
        else if (!(await duplicates.mayCreate(payload, mode))) return
        try {
            const openId = await save(payload, mode === 'open')
            finish()
            // After finish: closing the dialog rewrites the URL, so the navigation has to come last.
            if (openId) navigate(`/customers/${openId}`)
        } catch (error) {
            // A refused field is marked on the field itself; any other refusal shows one short message in the dialog.
            setExistingCustomer(parseEmailTakenCustomer(error))
            const marked = markRefusedFields(error, fieldNames, setError, t)
            if (marked === 0) setFailure(getErrorMessage(error, t('dialog.saveFailed')))
        }
    }

    const submitWith = (mode: CustomerSubmitMode, anyway = false) => async (formData: Partial<Customer>) => {
        const built = buildCustomerPayload(formData, customer)
        const payload = canEditPaymentTerms ? built : withoutPaymentTerms(built)
        // A held Enter or a double click must not send a second create before isPending has disabled the buttons.
        if (inFlight.current) return
        inFlight.current = true
        try {
            await saveAndFinish(payload, mode, anyway)
        } finally {
            inFlight.current = false
        }
    }

    /** Forgets the last refusal, so a reopened dialog starts clean. */
    const reset = () => {
        setFailure(null)
        setExistingCustomer(null)
        duplicates.clear()
    }

    return {
        duplicate: duplicates.warning,
        onCreateAnyway: submitWith(duplicates.warning?.mode ?? 'create', true),
        reset,
        onSubmit: submitWith('create'),
        onSubmitDefault: withOpen && !customer ? submitWith('open') : submitWith('create'),
        existingCustomer,
        failure,
        isPending: createMutation.isPending || updateMutation.isPending,
    }
}
