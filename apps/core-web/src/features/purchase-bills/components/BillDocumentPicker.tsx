import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, Camera, FileUp, Loader2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { downscaleCheckInPhoto } from '@/features/workshop/check-in/check-in-photo-downscale'
import {
    addBillPages,
    BILL_DOCUMENT_ACCEPT,
    isCameraPhoto,
    isPdfFile,
    moveBillPage,
    type BillPagesProblem,
} from '../document-file'

type Props = {
    pages: File[]
    onPagesChange: (pages: File[]) => void
    hasDocument?: boolean
    busy?: boolean
    /** One file chosen from the file dialog with no pages waiting: upload it right away. */
    onSingleFile?: (file: File) => void
    /** True while photos are being shrunk or `busy` is set. */
    onBusyChange?: (busy: boolean) => void
    /** Error from outside the picker, e.g. a failed upload. */
    error?: string | null
    /** Shown under the page list while pages are waiting. */
    children?: ReactNode
}

const PICKER_BUTTON = 'min-h-11 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring'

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

/** Small preview to tell pages apart; stays blank where the browser cannot show the photo (HEIC). */
function PageThumbnail({ file }: { file: File }) {
    const attach = useCallback(
        (node: HTMLImageElement | null) => {
            if (!node || typeof URL.createObjectURL !== 'function') return
            const url = URL.createObjectURL(file)
            node.src = url
            return () => URL.revokeObjectURL(url)
        },
        [file],
    )
    return (
        <img
            ref={attach}
            alt=""
            className="h-10 w-8 shrink-0 rounded-sm bg-muted object-cover text-transparent"
            onError={(event) => event.currentTarget.classList.add('invisible')}
        />
    )
}

function PageList({ pages, onPagesChange, disabled }: { pages: File[]; onPagesChange: (pages: File[]) => void; disabled: boolean }) {
    const { t } = useTranslation('finance')
    return (
        <ol className="w-full space-y-1 text-left" aria-label={t('purchaseBills.document.pages.list')}>
            {pages.map((file, index) => (
                <li key={`${file.name}-${file.size}-${index}`} className="flex items-center gap-1 rounded-md border pl-2">
                    {!isPdfFile(file) && <PageThumbnail file={file} />}
                    <span className="min-w-0 flex-1 truncate" title={file.name}>
                        {isPdfFile(file) ? file.name : `${t('purchaseBills.document.pages.page', { number: index + 1 })} · ${file.name}`}
                    </span>
                    {pages.length > 1 && (
                        <>
                            <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="h-11 w-11"
                                data-action-exempt="ui-state"
                                aria-label={t('purchaseBills.document.pages.up', { number: index + 1 })}
                                disabled={disabled || index === 0}
                                onClick={() => onPagesChange(moveBillPage(pages, index, -1))}
                            >
                                <ArrowUp className="h-4 w-4" />
                            </Button>
                            <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="h-11 w-11"
                                data-action-exempt="ui-state"
                                aria-label={t('purchaseBills.document.pages.down', { number: index + 1 })}
                                disabled={disabled || index === pages.length - 1}
                                onClick={() => onPagesChange(moveBillPage(pages, index, 1))}
                            >
                                <ArrowDown className="h-4 w-4" />
                            </Button>
                        </>
                    )}
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-11 w-11"
                        data-action-exempt="ui-state"
                        aria-label={t('purchaseBills.document.pages.remove', { number: index + 1 })}
                        disabled={disabled}
                        onClick={() => onPagesChange(pages.filter((_, position) => position !== index))}
                    >
                        <X className="h-4 w-4" />
                    </Button>
                </li>
            ))}
        </ol>
    )
}

/** Chooses the original of a bill: files or camera photos, with a reorderable list of pages. */
export function BillDocumentPicker({ pages, onPagesChange, hasDocument, busy = false, onSingleFile, onBusyChange, error, children }: Props) {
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

    const input = (testId: string, fromDialog: boolean, props: { accept: string; capture?: 'environment'; multiple?: boolean }) => (
        <input
            type="file"
            {...props}
            className="sr-only"
            disabled={disabled}
            data-testid={testId}
            onChange={(event) => {
                const picked = Array.from(event.target.files ?? [])
                event.target.value = ''
                void add(picked, fromDialog)
            }}
        />
    )
    const labelClass = disabled ? 'pointer-events-none opacity-50' : 'cursor-pointer'
    const chooseText = () => {
        if (busy) return t('purchaseBills.document.uploading')
        if (pages.length) return t('purchaseBills.document.pages.more')
        return hasDocument ? t('purchaseBills.document.replace') : t('purchaseBills.document.choose')
    }

    return (
        <div
            data-testid="purchase-bill-document-dropzone"
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
                event.preventDefault()
                if (!disabled) void add(Array.from(event.dataTransfer.files), true)
            }}
            className="flex flex-col items-center gap-2 rounded-md border border-dashed p-4 text-center text-sm"
        >
            {!hasDocument && !pages.length && <p className="text-muted-foreground">{t('purchaseBills.document.dropTitle')}</p>}
            {pages.length > 0 && <PageList pages={pages} onPagesChange={onPagesChange} disabled={disabled} />}
            <div className="flex flex-wrap justify-center gap-2">
                {/* Phones and tablets only: a mouse device has no camera to open. */}
                <Button variant="outline" className={`hidden pointer-coarse:inline-flex ${PICKER_BUTTON}`} asChild>
                    <label aria-disabled={disabled} className={labelClass}>
                        <Camera className="mr-2 h-4 w-4" />
                        {t('purchaseBills.document.takePhoto')}
                        {input('purchase-bill-document-camera', false, { accept: 'image/*', capture: 'environment' })}
                    </label>
                </Button>
                <Button variant="outline" className={PICKER_BUTTON} asChild>
                    <label aria-disabled={disabled} className={labelClass}>
                        {disabled ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileUp className="mr-2 h-4 w-4" />}
                        {chooseText()}
                        {input('purchase-bill-document-input', true, { accept: BILL_DOCUMENT_ACCEPT, multiple: true })}
                    </label>
                </Button>
            </div>
            {pages.length > 0 && children}
            {(reason ?? error) && (
                <p role="alert" className="text-sm text-destructive">
                    {reason ?? error}
                </p>
            )}
        </div>
    )
}
