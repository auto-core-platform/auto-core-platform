import { useId, useState } from 'react'
import { BookOpen, Check, ExternalLink, Keyboard, Monitor, Moon, Sun, UserRound } from 'lucide-react'
import { useTheme } from '@/components/theme/useTheme'
import { useTranslation } from 'react-i18next'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { SidebarMenu, SidebarMenuItem, useSidebar } from '@/components/ui/sidebar'
import { InstallAppMenuItem } from '@/components/pwa/InstallAppMenuItem'
import { DOCUMENTATION_URL } from '@/lib/external-links'
import { useUiLanguage, type UiLanguage } from '@/lib/i18n'
import { openShortcutHelp } from '@/features/shortcuts/shortcut-help-trigger'
import {
  setSingleKeyShortcutsEnabled,
  useSingleKeyShortcutsEnabled,
} from '@/features/shortcuts/single-key-shortcuts-setting'
import { SidebarDropdownButton } from './SidebarDropdownButton'

const THEME_CHOICES = [
  { value: 'light', icon: Sun },
  { value: 'dark', icon: Moon },
  { value: 'system', icon: Monitor },
] as const

type NavUserProps = {
  userEmail: string | null
  onSignOut: () => void
}

/** Two letters from the email address for the avatar, such as "JD" for "jane.doe@…". */
function initialsFor(email: string | null) {
  const [localPart = ''] = (email ?? '').split('@')
  const parts = localPart.split(/[._-]+/).filter(Boolean)
  const letters = parts.length > 1 ? `${parts[0][0]}${parts[1][0]}` : localPart.slice(0, 2)
  return letters.toUpperCase()
}

type UserLanguageItemsProps = {
  selection: ReturnType<typeof useUiLanguage>
  onSelected: () => void
}

function UserLanguageItems({ selection, onSelected }: UserLanguageItemsProps) {
  const { language, setLanguage, isSwitching, switchError, labels } = selection

  const chooseLanguage = async (next: UiLanguage, event: Event) => {
    event.preventDefault()
    if (await setLanguage(next)) onSelected()
  }

  return (
    <>
      <DropdownMenuLabel>{labels.section}</DropdownMenuLabel>
      {(['de', 'en'] as const).map((option) => (
        <DropdownMenuItem
          key={option}
          className="max-sm:min-h-11"
          disabled={isSwitching}
          onSelect={(event) => void chooseLanguage(option, event)}
          data-testid={`language-option-${option}`}
        >
          <span className="flex-1">{labels[option]}</span>
          {language === option ? <Check aria-hidden="true" /> : null}
        </DropdownMenuItem>
      ))}
      {isSwitching ? <p className="px-2 py-1.5 text-xs text-muted-foreground">{labels.pending}</p> : null}
      {switchError ? (
        <p role="alert" className="px-2 py-1.5 text-xs text-destructive">
          {labels.error}
        </p>
      ) : null}
    </>
  )
}

/** Account menu in the sidebar footer: UI language, theme, help and sign out. */
export function NavUser({ userEmail, onSignOut }: NavUserProps) {
  const { t } = useTranslation('nav')
  const { t: tCommon } = useTranslation('common')
  const { isMobile } = useSidebar()
  const [open, setOpen] = useState(false)
  const languageSelection = useUiLanguage()
  const { theme = 'system', setTheme } = useTheme()
  const singleKeyShortcuts = useSingleKeyShortcutsEnabled()
  const shortcutsLabelId = useId()
  const themeLabelBaseId = useId()
  const initials = initialsFor(userEmail)
  const accountLabel = userEmail ?? tCommon('profile.menuLabel')

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu open={open} onOpenChange={setOpen}>
          <DropdownMenuTrigger asChild>
            <SidebarDropdownButton
              icon={initials ? initials : <UserRound />}
              title={accountLabel}
              tooltip={accountLabel}
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            side={isMobile ? 'bottom' : 'right'}
            sideOffset={4}
            className="min-w-56 rounded-lg"
          >
            <UserLanguageItems selection={languageSelection} onSelected={() => setOpen(false)} />

            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t('user.theme.section')}</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={theme} onValueChange={setTheme}>
              {THEME_CHOICES.map(({ value, icon: Icon }) => {
                const labelId = `${themeLabelBaseId}-${value}`
                return (
                  <DropdownMenuRadioItem
                    key={value}
                    value={value}
                    aria-labelledby={labelId}
                    className="max-sm:min-h-11"
                    data-testid={`theme-option-${value}`}
                  >
                    <Icon aria-hidden="true" className="mr-2 h-4 w-4" />
                    <span id={labelId}>{t(`user.theme.${value}`)}</span>
                  </DropdownMenuRadioItem>
                )
              })}
            </DropdownMenuRadioGroup>

            <DropdownMenuSeparator />
            <DropdownMenuCheckboxItem
              checked={singleKeyShortcuts}
              onCheckedChange={setSingleKeyShortcutsEnabled}
              onSelect={(event) => event.preventDefault()}
              aria-labelledby={shortcutsLabelId}
              className="max-sm:min-h-11"
              data-testid="single-key-shortcuts-toggle"
            >
              <span id={shortcutsLabelId}>{t('user.singleKeyShortcuts')}</span>
            </DropdownMenuCheckboxItem>
            <DropdownMenuItem onSelect={openShortcutHelp} className="max-sm:min-h-11">
              <Keyboard aria-hidden="true" />
              <span className="flex-1">{t('user.shortcutsHelp')}</span>
            </DropdownMenuItem>

            <DropdownMenuSeparator />
            <InstallAppMenuItem />
            <DropdownMenuItem asChild>
              <a
                href={DOCUMENTATION_URL}
                target="_blank"
                rel="noopener noreferrer"
                title={t('user.helpDocsOpensNewTab')}
              >
                <BookOpen aria-hidden="true" />
                <span className="flex-1">{t('user.helpDocs')}</span>
                <ExternalLink aria-hidden="true" className="text-muted-foreground" />
              </a>
            </DropdownMenuItem>

            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onSignOut}>{tCommon('profile.signOut')}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
