export type ThemeChoice = 'system' | 'light' | 'dark'

const KEY = 'saathi.theme'
const CHOICES: ThemeChoice[] = ['system', 'light', 'dark']

export function readThemeChoice(): ThemeChoice {
  let stored: string | null = null
  try {
    stored = localStorage.getItem(KEY)
  } catch {
    // Storage blocked (some private modes): follow the phone instead of failing to start.
  }
  return CHOICES.find((choice) => choice === stored) ?? 'system'
}

/** "system" removes the attribute, so the phone's setting decides (see index.css). */
export function applyTheme(choice: ThemeChoice) {
  if (choice === 'system') delete document.documentElement.dataset.theme
  else document.documentElement.dataset.theme = choice
}

export function saveThemeChoice(choice: ThemeChoice) {
  applyTheme(choice)
  try {
    if (choice === 'system') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, choice)
  } catch {
    // Storage blocked: the choice still applies for this visit.
  }
}
