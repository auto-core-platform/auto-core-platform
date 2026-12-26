import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { findCustomersByEmail, type CustomerDuplicate } from '@/api/customer-duplicates'

const DEBOUNCE_MS = 400

type Props = { email: string; /** The customer being edited, left out of the hits. */ excludeId?: string }

/** "Adresse schon bei Name" with the way to that customer. A shared address is allowed, so saving stays possible (AUT-4311). */
export function CustomerSharedEmailHint({ email, excludeId }: Props) {
    const { t } = useTranslation('customers')
    const [found, setFound] = useState<{ email: string; hits: CustomerDuplicate[] }>({ email: '', hits: [] })
    const address = email.trim()

    useEffect(() => {
        if (!address.includes('@')) return
        let stale = false
        const lookup = async () => {
            try {
                const hits = await findCustomersByEmail(address, excludeId)
                if (!stale) setFound({ email: address, hits })
            } catch {
                // The hint is advisory: a failed lookup shows nothing.
            }
        }
        const timer = window.setTimeout(() => void lookup(), DEBOUNCE_MS)
        return () => {
            stale = true
            window.clearTimeout(timer)
        }
    }, [address, excludeId])

    if (found.email !== address || found.hits.length === 0) return null
    return (
        <div role="status" data-testid="customer-shared-email" className="text-sm text-muted-foreground">
            {found.hits.map((hit) => (
                <p key={hit.id} className="min-w-0 break-words">
                    <Link
                        to={`/customers/${hit.id}`}
                        className="inline-flex min-h-11 items-center underline underline-offset-2"
                    >
                        {t('dialog.emailUsedBy', { name: hit.display_name })}
                    </Link>
                </p>
            ))}
        </div>
    )
}
