import * as React from 'react'
import { InfoHint } from '@/components/ui/info-hint'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  useUpdateVoiceTranslationSettings,
  useVoiceTranslationSettings,
} from '@/api/voice-translation'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TARGET_LANGUAGE_CODES, formatTargetLanguage } from '@/constants/voice-languages'
import { getErrorMessage } from '@/lib/error-utils'
import { VoiceIntegrationStatus } from '@/components/settings/voice-integration-status'
import { SettingsLoadFailedState, SettingsTabLoadingState } from '@/components/settings/settings-tab-shared'
import { Textarea } from '@/components/ui/textarea'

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
  const { data, isLoading, isError, refetch } = useVoiceTranslationSettings()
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

  const hasUnsavedChanges =
    Boolean(formState.googleServiceAccountJson.trim()) ||
    (data !== undefined &&
      (formState.targetLanguageCode !== data.targetLanguageCode ||
        formState.googleProjectId !== (data.googleProjectId ?? '') ||
        formState.googleLocation !== data.googleLocation))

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

  if (isError || !data) {
    return (
      <SettingsLoadFailedState
        message={t('voiceTranslation.loadFailed')}
        onRetry={() => void refetch()}
      />
    )
  }

  return (
    <Card>
      <CardContent className="pt-6">
        <form onSubmit={handleSave} className='space-y-4'>
          <p className='text-sm text-muted-foreground'>
            {t('voiceTranslation.purpose')}
          </p>
          <div className='grid gap-2'>
            <div className='flex items-center gap-1.5'>
              <Label htmlFor='voice-target-language'>{t('voiceTranslation.targetLanguage')}</Label>
              <InfoHint label={t('voiceTranslation.targetLanguageInfoAria')}>
                {t('voiceTranslation.targetLanguageHint')}
              </InfoHint>
            </div>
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
            <div className='flex items-center gap-1.5'>
              <Label htmlFor='voice-google-project'>{t('voiceTranslation.projectId')}</Label>
              <InfoHint label={t('voiceTranslation.projectIdInfoAria')}>{t('voiceTranslation.projectIdHint')}</InfoHint>
            </div>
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
            <div className='flex items-center gap-1.5'>
              <Label htmlFor='voice-google-location'>{t('voiceTranslation.location')}</Label>
              <InfoHint label={t('voiceTranslation.locationInfoAria')}>{t('voiceTranslation.locationHint')}</InfoHint>
            </div>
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
              <InfoHint label={t('voiceTranslation.credentialInfoAria')}>
                  {t('voiceTranslation.credentialInfo')}
                </InfoHint>
            </div>
            <Textarea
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
            <label className='flex max-sm:min-h-11 items-center gap-2 text-sm text-muted-foreground'>
              <input
                type='checkbox'
                checked={showCredential}
                onChange={(event) => setShowCredential(event.target.checked)}
              />
              {t('voiceTranslation.showCredential')}
            </label>
          </div>

          <VoiceIntegrationStatus
            key={data?.updatedAt}
            hasCredential={Boolean(data?.hasGoogleCredential)}
            hasUnsavedChanges={hasUnsavedChanges}
          />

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
