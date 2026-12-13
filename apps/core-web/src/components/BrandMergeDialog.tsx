import * as React from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import {
    AlertDialog,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { InfoHint } from "@/components/ui/info-hint"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { Brand } from "@/api/types"
import { useMergeBrand } from "@/api/brands"
import { getErrorMessage } from "@/lib/error-utils"

interface BrandMergeDialogProps {
    brand: Brand | null
    brands: Brand[]
    open: boolean
    onClose: () => void
}

export function BrandMergeDialog({ brand, brands, open, onClose }: BrandMergeDialogProps) {
    const { t } = useTranslation("settings")
    const mergeMutation = useMergeBrand()
    const [targetId, setTargetId] = React.useState("")
    const [error, setError] = React.useState<string | null>(null)
    const targets = brands.filter((candidate) => candidate.id !== brand?.id && candidate.isActive)

    const close = () => {
        setTargetId("")
        setError(null)
        onClose()
    }

    const confirm = async () => {
        if (!brand || targetId === "") return
        try {
            await mergeMutation.mutateAsync({ id: brand.id, targetBrandId: Number(targetId) })
            toast.success(t("brands.toast.merged"))
            close()
        } catch (caught: unknown) {
            setError(getErrorMessage(caught, t("brands.toast.mergeFailed")))
        }
    }

    return (
        <AlertDialog open={open} onOpenChange={(next) => { if (!next) close() }}>
            <AlertDialogContent>
                <AlertDialogHeader>
                    <div className="flex items-center gap-2">
                        <AlertDialogTitle>{t("brands.merge.title", { name: brand?.name ?? "" })}</AlertDialogTitle>
                        <InfoHint label={t("brands.merge.hintLabel")}>{t("brands.merge.info", { name: brand?.name ?? "" })}</InfoHint>
                    </div>
                    <AlertDialogDescription className="sr-only">{t("brands.merge.a11y")}</AlertDialogDescription>
                </AlertDialogHeader>
                <div className="space-y-2">
                    <span id="brand-merge-target-label" className="text-sm font-medium">{t("brands.merge.target")}</span>
                    <Select value={targetId} onValueChange={setTargetId}>
                        <SelectTrigger className="min-h-11" aria-labelledby="brand-merge-target-label">
                            <SelectValue placeholder={t("brands.merge.targetPlaceholder")} />
                        </SelectTrigger>
                        <SelectContent>
                            {targets.map((target) => (
                                <SelectItem key={target.id} value={String(target.id)}>{target.name}</SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>
                {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                <AlertDialogFooter>
                    <AlertDialogCancel className="min-h-11">{t("brands.merge.cancel")}</AlertDialogCancel>
                    {/* A plain button: AlertDialogAction would close the dialog before the merge result is known. */}
                    <Button className="min-h-11" disabled={targetId === "" || mergeMutation.isPending} onClick={confirm}>
                        {t("brands.merge.action")}
                    </Button>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    )
}
