import type { Ref } from 'react'

/** The file picker behind an upload button: opened through `ref`, takes PDF, JPEG or PNG, one file at a time. */
export function HiddenFileInput({ ref, label, onFile }: { ref: Ref<HTMLInputElement>; label: string; onFile: (file: File) => void }) {
    return (
        <input
            ref={ref}
            type="file"
            accept="application/pdf,image/jpeg,image/png"
            className="sr-only"
            tabIndex={-1}
            aria-label={label}
            onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file) onFile(file)
            }}
        />
    )
}
