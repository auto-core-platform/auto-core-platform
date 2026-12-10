import { useEffect, useRef, useState } from 'react'
import type { UseFormWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useRegisterIntake } from '../../api/workshop'
import type { RegisterIntakePayload } from '../../api/types'
import { Button } from '../ui/button'
import { getErrorBody, getErrorCode } from '../../lib/error-utils'
import { parseExistingVehicle, type ExistingVehicle } from './QuickRegisterExistingVehicle'

const EMAIL_MATCH_CODE = 'WORKSHOP_INTAKE_CUSTOMER_EMAIL_MATCH'

export interface CustomerMatchCandidate {
    id: string
    name: string
    phone?: string
}

/** The existing customer behind the 409 email match, or null for any other error. */
export function customerMatchFromError(error: unknown): CustomerMatchCandidate | null {
    if (getErrorCode(error) !== EMAIL_MATCH_CODE) return null
    const body = getErrorBody(error)
    const id = body?.candidateCustomerId
    const name = body?.candidateName
    if (typeof id !== 'string' || typeof name !== 'string') return null
    const phone = body?.candidatePhone
    return { id, name, phone: typeof phone === 'string' ? phone : undefined }
}

export type CustomerMatchChoice = { customerId: string } | { createNewCustomer: true }

interface QuickRegisterCustomerMatchProps {
    candidate: CustomerMatchCandidate | null
    disabled: boolean
    onChoose: (choice: CustomerMatchChoice) => void
}

/** Asks whether to use the customer behind the email or create a new one; scrolls the whole prompt into view and focuses the first button. */
export function QuickRegisterCustomerMatch({ candidate, disabled, onChoose }: QuickRegisterCustomerMatchProps) {
    const { t } = useTranslation('workshop')
    const containerRef = useRef<HTMLDivElement>(null)
    const useExistingRef = useRef<HTMLButtonElement>(null)
    useEffect(() => {
        if (!candidate) return
        containerRef.current?.scrollIntoView?.({ block: 'start' })
        useExistingRef.current?.focus({ preventScroll: true })
    }, [candidate])
    if (!candidate) return null
    return (
        <div ref={containerRef} role="alert" data-testid="customer-match" className="scroll-mt-16 space-y-2 rounded-md border border-warning/50 p-3 text-sm">
            <p className="font-medium">{t('quickRegister.match.title')}</p>
            <p>{candidate.phone ? `${candidate.name}, ${candidate.phone}` : candidate.name}</p>
            <div className="flex flex-col gap-2 sm:flex-row">
                <Button ref={useExistingRef} type="button" disabled={disabled} onClick={() => onChoose({ customerId: candidate.id })}>{t('quickRegister.match.useExisting')}</Button>
                <Button type="button" variant="outline" disabled={disabled} onClick={() => onChoose({ createNewCustomer: true })}>{t('quickRegister.match.createNew')}</Button>
            </div>
        </div>
    )
}

type CustomerMatch = { candidate: CustomerMatchCandidate; payload: RegisterIntakePayload }
type VehicleMatch = { vehicle: ExistingVehicle; payload: RegisterIntakePayload }

/** Submits the quick registration and holds the prompt a 409 raises: email match (AUT-1943) or existing VIN (AUT-1942). */
export function useQuickRegisterSubmit(callbacks: {
    onRegistered: (result: unknown) => void
    onOtherError: (error: unknown) => void
    watch: UseFormWatch<RegisterIntakePayload>
}) {
    const { t } = useTranslation('workshop')
    const mutation = useRegisterIntake()
    const [match, setMatch] = useState<CustomerMatch | null>(null)
    const [vehicleMatch, setVehicleMatch] = useState<VehicleMatch | null>(null)
    const { watch } = callbacks
    // Editing the form drops the prompt, so a retry never resends stale values.
    useEffect(() => {
        const subscription = watch(() => {
            setMatch(null)
            setVehicleMatch(null)
        })
        return () => subscription.unsubscribe()
    }, [watch])
    const submit = (payload: RegisterIntakePayload) => {
        mutation.mutate(payload, {
            onSuccess: (result) => {
                toast.success(t('quickRegister.success'))
                setMatch(null)
                setVehicleMatch(null)
                callbacks.onRegistered(result)
            },
            onError: (error) => {
                const candidate = customerMatchFromError(error)
                const vehicle = candidate ? null : parseExistingVehicle(error)
                if (candidate) setMatch({ candidate, payload })
                else if (vehicle) setVehicleMatch({ vehicle, payload })
                else callbacks.onOtherError(error)
            },
        })
    }
    const choose = (choice: CustomerMatchChoice) => {
        if (match) submit({ ...match.payload, ...choice })
    }
    /** Hands the existing vehicle (same VIN) to the customer of the submitted values. */
    const confirmOwnerChange = () => {
        if (vehicleMatch) submit({ ...vehicleMatch.payload, confirmOwnerChange: true })
    }
    const clearMatch = () => {
        setMatch(null)
        setVehicleMatch(null)
    }
    return {
        isPending: mutation.isPending,
        candidate: match?.candidate ?? null,
        existingVehicle: vehicleMatch?.vehicle ?? null,
        submit,
        choose,
        confirmOwnerChange,
        clearMatch,
    }
}
