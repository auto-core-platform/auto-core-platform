import { useTranslation } from 'react-i18next'
import { DateField } from '@/components/ui/date-field'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { PostingDateField } from '@/features/posting-date/PostingDateField'
import type { useCreditDates } from './use-credit-dates'

export function VendorCreditDateFields({ dates }: { dates: ReturnType<typeof useCreditDates> }) {
    const { t } = useTranslation('finance')
    return (
        <>
            {/* The calendar button is 36px on a mouse screen by default. */}
            <div className="space-y-1.5 [&_button]:min-h-11 [&_button]:min-w-11">
                <Label htmlFor="credit-date" className={REQUIRED_LABEL_CLASS}>{t('vendorCredit.form.date')}</Label>
                <DateField id="credit-date" required className="min-h-11" value={dates.creditDate} onChange={dates.changeCreditDate} />
            </div>
            <div className="[&_button]:min-h-11 [&_button]:min-w-11">
                <PostingDateField
                    className="min-h-11"
                    documentDate={dates.creditDate}
                    choice={dates.postingChoice}
                    lockDay={dates.lockDay}
                    onChange={dates.setPostingChoice}
                    onInvalidChange={dates.setPostingInvalid}
                />
            </div>
        </>
    )
}
