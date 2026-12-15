import { useTranslation } from 'react-i18next'
import { Input } from '@/components/ui/input'

export interface SeriesRange {
    from: string
    to: string
}

interface LocationSeriesFieldsProps {
    enabled: boolean
    range: SeriesRange
    onEnabledChange: (enabled: boolean) => void
    onRangeChange: (range: SeriesRange) => void
    preview: string | null
}

export function LocationSeriesFields({ enabled, range, onEnabledChange, onRangeChange, preview }: LocationSeriesFieldsProps) {
    const { t } = useTranslation('settings')
    return (
        <div className="space-y-2">
            <label className="flex items-center gap-2 text-sm font-medium min-h-11">
                <input
                    type="checkbox"
                    className="h-4 w-4"
                    checked={enabled}
                    onChange={e => onEnabledChange(e.target.checked)}
                />
                {t('storageLocations.series.toggle')}
            </label>
            {enabled && (
                <div className="grid grid-cols-2 gap-2">
                    {(['from', 'to'] as const).map(key => (
                        <div key={key} className="space-y-1">
                            <label htmlFor={`location-series-${key}`} className="text-sm font-medium">{t(`storageLocations.series.${key}`)}</label>
                            <Input
                                id={`location-series-${key}`}
                                type="number"
                                min={0}
                                className="min-h-11"
                                value={range[key]}
                                onChange={e => onRangeChange({ ...range, [key]: e.target.value })}
                            />
                        </div>
                    ))}
                </div>
            )}
            {enabled && preview && (
                <p className="text-sm text-muted-foreground" data-testid="location-series-preview">
                    {t('storageLocations.series.preview', { codes: preview })}
                </p>
            )}
        </div>
    )
}
