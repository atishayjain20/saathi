import { applyTheme, readThemeChoice, saveThemeChoice } from './theme'

afterEach(() => {
  localStorage.clear()
  delete document.documentElement.dataset.theme
})

describe('theme choice', () => {
  it('is "system" when nothing is stored or the stored value is not a known choice', () => {
    expect(readThemeChoice()).toBe('system')
    localStorage.setItem('saathi.theme', 'purple')
    expect(readThemeChoice()).toBe('system')
  })

  it('saves light or dark, sets data-theme, and reads it back', () => {
    saveThemeChoice('dark')
    expect(localStorage.getItem('saathi.theme')).toBe('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(readThemeChoice()).toBe('dark')
  })

  it('"system" removes both the stored value and data-theme', () => {
    saveThemeChoice('light')
    saveThemeChoice('system')
    expect(localStorage.getItem('saathi.theme')).toBeNull()
    expect(document.documentElement.dataset.theme).toBeUndefined()
  })

  it('applyTheme alone does not store anything', () => {
    applyTheme('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(localStorage.getItem('saathi.theme')).toBeNull()
  })
})

describe('when storage is blocked', () => {
  it('still starts on the phone setting and applies a choice for this visit', () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    expect(readThemeChoice()).toBe('system')
    saveThemeChoice('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
    get.mockRestore(); set.mockRestore()
    saveThemeChoice('system')
  })
})
