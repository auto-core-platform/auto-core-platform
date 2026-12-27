import { useCallback } from 'react'
import type { ReactNode, Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, Camera, FileUp, Loader2, X, type LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { BILL_DOCUMENT_ACCEPT, isPdfFile, moveBillPage } from '../document-file'
import { useBillPagePicking } from '../hooks/useBillPagePicking'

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
    /** The file input, for an action that opens the file dialog. */
    inputRef?: Ref<HTMLInputElement>
    /** Shown under the page list while pages are waiting. */
    children?: ReactNode
}

const PICKER_BUTTON = 'min-h-11 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring'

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

type PickerButtonProps = {
    icon: LucideIcon
    iconClassName?: string
    label: string
    className?: string
    disabled: boolean
    testId: string
    accept: string
    capture?: 'environment'
    multiple?: boolean
    onPick: (files: File[]) => void
    inputRef?: Ref<HTMLInputElement>
}

/** A button that opens a file input; the input is emptied so the same file can be picked again. */
function PickerButton({ icon: Icon, iconClassName, label, className, disabled, testId, onPick, inputRef, ...input }: PickerButtonProps) {
    return (
        <Button variant="outline" className={cn(PICKER_BUTTON, className)} asChild>
            <label aria-disabled={disabled} className={disabled ? 'pointer-events-none opacity-50' : 'cursor-pointer'}>
                <Icon className={cn('mr-2 h-4 w-4', iconClassName)} />
                {label}
                <input
                    ref={inputRef}
                    type="file"
                    {...input}
                    className="sr-only"
                    disabled={disabled}
                    data-testid={testId}
                    onChange={(event) => {
                        const picked = Array.from(event.target.files ?? [])
                        event.target.value = ''
                        onPick(picked)
                    }}
                />
            </label>
        </Button>
    )
}

/** Chooses the original of a bill: files or camera photos, with a reorderable list of pages. */
export function BillDocumentPicker({ pages, onPagesChange, hasDocument, busy = false, onSingleFile, onBusyChange, error, inputRef, children }: Props) {
    const { t } = useTranslation('finance')
    const { add, reason, disabled } = useBillPagePicking({ pages, onPagesChange, busy, onSingleFile, onBusyChange })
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
                <PickerButton
                    icon={Camera}
                    label={t('purchaseBills.document.takePhoto')}
                    className="hidden pointer-coarse:inline-flex"
                    disabled={disabled}
                    testId="purchase-bill-document-camera"
                    accept="image/*"
                    capture="environment"
                    onPick={(files) => void add(files, false)}
                />
                <PickerButton
                    icon={disabled ? Loader2 : FileUp}
                    iconClassName={disabled ? 'animate-spin' : undefined}
                    label={chooseText()}
                    disabled={disabled}
                    testId="purchase-bill-document-input"
                    accept={BILL_DOCUMENT_ACCEPT}
                    multiple
                    onPick={(files) => void add(files, true)}
                    inputRef={inputRef}
                />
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
