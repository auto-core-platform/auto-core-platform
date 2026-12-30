import { isIosSafari, isStandaloneDisplay } from './install-prompt'

export const IOS_INSTALL_HINT_DISMISSED_KEY = 'acp:ios-install-hint-dismissed'

/** Safari on iOS has no install prompt: show the "Add to Home Screen" steps once per device, never in the installed app. */
export function shouldShowIosInstallHint(): boolean {
  try {
    return (
      isIosSafari(navigator.userAgent, navigator.maxTouchPoints) &&
      !isStandaloneDisplay() &&
      window.localStorage.getItem(IOS_INSTALL_HINT_DISMISSED_KEY) === null
    )
  } catch {
    return false
  }
}

export function rememberIosInstallHint() {
  try {
    window.localStorage.setItem(IOS_INSTALL_HINT_DISMISSED_KEY, '1')
  } catch {
    // Private mode: the hint may show again next time.
  }
}
