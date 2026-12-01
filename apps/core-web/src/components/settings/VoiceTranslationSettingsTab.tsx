import * as React from 'react'
import { Info } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  useUpdateVoiceTranslationSettings,
  useVoiceTranslationSettings,
} from '@/api/voice-translation'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TARGET_LANGUAGE_CODES, formatTargetLanguage } from '@/constants/voice-languages'
import { getErrorMessage } from '@/lib/error-utils'
import { SettingsTabLoadingState } from '@/components/settings/settings-tab-shared'

type FormState = {
  targetLanguageCode: string
  googleProjectId: string
  googleLocation: string
  googleServiceAccountJson: string
}

const defaultFormState: FormState = {
  targetLanguageCode: 'de',
  googleProjectId: '',
  googleLocation: 'global',
  googleServiceAccountJson: '',
}

export function VoiceTranslationSettingsTab() {
  const { t } = useTranslation('settings')
  const { data, isLoading } = useVoiceTranslationSettings()
  const updateMutation = useUpdateVoiceTranslationSettings()
  const [formState, setFormState] = React.useState<FormState>(defaultFormState)
  const [showCredential, setShowCredential] = React.useState(false)

  React.useEffect(() => {
    if (!data) return
    setFormState((previous) => ({
      ...previous,
      targetLanguageCode: data.targetLanguageCode,
      googleProjectId: data.googleProjectId ?? '',
      googleLocation: data.googleLocation,
      googleServiceAccountJson: '',
    }))
  }, [data])

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault()
    const isOverwritingCredential =
      Boolean(data?.hasGoogleCredential) && Boolean(formState.googleServiceAccountJson.trim())
    if (
      isOverwritingCredential &&
      !window.confirm(t('voiceTranslation.overwriteConfirm'))
    ) {
      return
    }
    try {
      await updateMutation.mutateAsync({
        targetLanguageCode: formState.targetLanguageCode,
        googleProjectId: formState.googleProjectId || null,
        googleLocation: formState.googleLocation,
        ...(formState.googleServiceAccountJson.trim()
          ? { googleServiceAccountJson: formState.googleServiceAccountJson.trim() }
          : {}),
      })
      setFormState((previous) => ({ ...previous, googleServiceAccountJson: '' }))
      toast.success(t('voiceTranslation.toast.saved'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('voiceTranslation.toast.saveFailed')))
    }
  }

  if (isLoading) {
    return (
      <SettingsTabLoadingState className='py-12' label={t('voiceTranslation.loading')} />
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('voiceTranslation.title')}</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSave} className='space-y-4'>
          <div className='grid gap-2'>
            <Label htmlFor='voice-target-language'>{t('voiceTranslation.targetLanguage')}</Label>
            <Select
              value={formState.targetLanguageCode}
              onValueChange={(value) =>
                setFormState((previous) => ({ ...previous, targetLanguageCode: value }))
              }
            >
              <SelectTrigger id='voice-target-language' className='w-full max-w-md'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TARGET_LANGUAGE_CODES.map((code) => (
                  <SelectItem key={code} value={code}>
                    {formatTargetLanguage(code)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className='grid gap-2 max-w-md'>
            <Label htmlFor='voice-google-project'>{t('voiceTranslation.projectId')}</Label>
            <Input
              id='voice-google-project'
              value={formState.googleProjectId}
              onChange={(event) =>
                setFormState((previous) => ({ ...previous, googleProjectId: event.target.value }))
              }
              placeholder={t('voiceTranslation.projectIdPlaceholder')}
            />
          </div>

          <div className='grid gap-2 max-w-md'>
            <Label htmlFor='voice-google-location'>{t('voiceTranslation.location')}</Label>
            <Input
              id='voice-google-location'
              value={formState.googleLocation}
              onChange={(event) =>
                setFormState((previous) => ({ ...previous, googleLocation: event.target.value }))
              }
              placeholder={t('voiceTranslation.locationPlaceholder')}
            />
          </div>

          <div className='grid gap-2'>
            <div className='flex items-center gap-1.5'>
              <Label htmlFor='voice-google-credential'>
                {t('voiceTranslation.credential')}
              </Label>
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type='button'
                    className='text-muted-foreground hover:text-foreground inline-flex items-center justify-center h-11 w-11 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
                    aria-label={t('voiceTranslation.credentialInfoAria')}
                  >
                    <Info className='h-4 w-4' />
                  </button>
                </PopoverTrigger>
                <PopoverContent className='w-80 text-xs'>
                  {t('voiceTranslation.credentialInfo')}
                </PopoverContent>
              </Popover>
            </div>
            <textarea
              id='voice-google-credential'
              className='min-h-[160px] w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm font-mono'
              value={
                showCredential
                  ? formState.googleServiceAccountJson
                  : formState.googleServiceAccountJson
                    ? '••••••••••••••••••••••••••••••••'
                    : ''
              }
              onChange={
                showCredential
                  ? (event) =>
                      setFormState((previous) => ({
                        ...previous,
                        googleServiceAccountJson: event.target.value,
                      }))
                  : undefined
              }
              readOnly={!showCredential}
              placeholder={t('voiceTranslation.credentialPlaceholder')}
            />
            {!data?.hasGoogleCredential ? (
              <p className='text-sm text-muted-foreground'>
                {t('voiceTranslation.credentialNotConfigured')}
              </p>
            ) : null}
            <label className='flex max-sm:min-h-11 items-center gap-2 text-sm text-muted-foreground'>
              <input
                type='checkbox'
                checked={showCredential}
                onChange={(event) => setShowCredential(event.target.checked)}
              />
              {t('voiceTranslation.showCredential')}
            </label>
          </div>

          <div className='flex justify-end'>
            <Button type='submit' disabled={updateMutation.isPending}>
              {updateMutation.isPending ? t('voiceTranslation.saving') : t('voiceTranslation.save')}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  )
}
