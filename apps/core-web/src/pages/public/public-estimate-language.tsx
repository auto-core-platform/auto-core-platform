import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { changeUiLanguage } from '@/lib/i18n'
import { SUPPORTED_UI_LANGUAGES, type UiLanguage } from '@/lib/i18n/constants'
import { readStoredUiLanguage } from '@/lib/i18n/storage'

/** A link that shows no estimate names no customer, so the browser is the only hint about their language. */
export function preferredPageLanguage(browserLanguage: string): UiLanguage {
  return readStoredUiLanguage() ?? (browserLanguage.toLowerCase().startsWith('en') ? 'en' : 'de')
}

/** Switches the page language. The choice is not stored: it belongs to this visit of the link. */
export async function showPageLanguage(language: UiLanguage | undefined): Promise<void> {
  if (!language) return
  try {
    await changeUiLanguage(language)
  } catch {
    // The page stays in the language it has; it is still readable and usable.
  }
}

/** "DE | EN". It only changes the texts, so ticks and the typed name stay. */
export function LanguageSwitch() {
  const { t, i18n: instance } = useTranslation('workshop')
  return (
    <div className='mb-2 flex justify-end gap-1' role='group' aria-label={t('publicEstimateApproval.languageSwitchAria')}>
      {SUPPORTED_UI_LANGUAGES.map((language) => (
        <Button
          key={language}
          type='button'
          variant={instance.language === language ? 'secondary' : 'ghost'}
          className='min-h-11 min-w-11'
          aria-pressed={instance.language === language}
          data-action-exempt='ui-state'
          onClick={() => void showPageLanguage(language)}
        >
          {language.toUpperCase()}
        </Button>
      ))}
    </div>
  )
}
