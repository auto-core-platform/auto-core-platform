import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { downscaleCheckInPhoto } from '@/features/workshop/check-in/check-in-photo-downscale'
import { addBillPages, isCameraPhoto, type BillPagesProblem } from '../document-file'

const PROBLEM_KEYS = {
    invalidType: 'invalidTypeBill',
    tooLarge: 'tooLarge',
    pdfAlone: 'pdfAlone',
    tooMany: 'tooMany',
} as const satisfies Record<BillPagesProblem, string>

/** One after the other, so a phone does not decode several large photos at once. */
async function shrinkPhotos(files: File[]): Promise<File[]> {
    const prepared: File[] = []
    for (const file of files) prepared.push(isCameraPhoto(file) ? await downscaleCheckInPhoto(file) : file)
    return prepared
}

type Params = {
    pages: File[]
    onPagesChange: (pages: File[]) => void
    busy: boolean
    onSingleFile?: (file: File) => void
    onBusyChange?: (busy: boolean) => void
}

/** Takes picked files: shrinks photos, adds them as pages and keeps the reason of a refusal. */
export function useBillPagePicking({ pages, onPagesChange, busy, onSingleFile, onBusyChange }: Params) {
    const { t } = useTranslation('finance')
    const [preparing, setPreparing] = useState(false)
    // The reason stays on the card; a toast alone disappears before it is read.
    const [reason, setReason] = useState<string | null>(null)
    const disabled = busy || preparing
    useEffect(() => {
        onBusyChange?.(disabled)
        return () => onBusyChange?.(false)
    }, [disabled, onBusyChange])

    const refuse = (problem: BillPagesProblem) => {
        const text = t(`purchaseBills.document.toast.${PROBLEM_KEYS[problem]}`)
        setReason(text)
        toast.error(text)
    }
    const accept = (next: File[], fromDialog: boolean) => {
        setReason(null)
        const uploadNow = fromDialog && !pages.length && next.length === 1
        if (uploadNow && onSingleFile) onSingleFile(next[0])
        else onPagesChange(next)
    }
    const add = async (picked: File[], fromDialog: boolean) => {
        if (!picked.length) return
        setPreparing(true)
        const prepared = await shrinkPhotos(picked)
        setPreparing(false)

        const result = addBillPages(pages, prepared)
        if ('problem' in result) refuse(result.problem)
        else accept(result.pages, fromDialog)
    }

    return { add, reason, disabled }
}
