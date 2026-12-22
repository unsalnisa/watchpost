import { useState, useSyncExternalStore } from 'react'

export type Theme = 'system' | 'light' | 'dark'

const THEME_KEY = 'watchpost-theme'

export function readTheme(): Theme {
  try {
    const stored = localStorage.getItem(THEME_KEY)
    return stored === 'light' || stored === 'dark' ? stored : 'system'
  } catch {
    return 'system'
  }
}

export function applyTheme(theme: Theme) {
  if (theme === 'system') delete document.documentElement.dataset.theme
  else document.documentElement.dataset.theme = theme
}

export function useTheme(): [Theme, (theme: Theme) => void] {
  const [theme, setTheme] = useState(readTheme)
  return [theme, (next) => {
    setTheme(next)
    applyTheme(next)
    try {
      localStorage.setItem(THEME_KEY, next)
    } catch {
      return
    }
  }]
}

let paused = false
const listeners = new Set<() => void>()

export const isPaused = () => paused

export function onPauseChange(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function setPaused(next: boolean) {
  paused = next
  listeners.forEach((listener) => listener())
}

export const usePaused = () => useSyncExternalStore(onPauseChange, isPaused)
