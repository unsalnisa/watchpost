import { useEffect, useRef, useState } from 'react'
import { apiPath, useApi, type Overview } from './api'
import { CommandPalette } from './CommandPalette'
import { ErrorBoundary } from './ErrorBoundary'
import { Eye, Icon } from './icons'
import { AlertsPage } from './pages/Alerts'
import { ErrorsPage } from './pages/Errors'
import { LogsPage } from './pages/Logs'
import { OverviewPage } from './pages/Overview'
import { QueriesPage } from './pages/Queries'
import { TracesPage } from './pages/Traces'
import { setPaused, usePaused, useTheme, type Theme } from './preferences'
import { link, useRoute, type PageProps } from './route'
import { Toasts } from './toast'
import { Segmented } from './ui'

const pages = {
  overview: { label: 'Genel bakış', short: 'Genel', component: OverviewPage },
  errors: { label: 'Hatalar', short: 'Hatalar', component: ErrorsPage },
  traces: { label: 'İzler', short: 'İzler', component: TracesPage },
  queries: { label: 'Veritabanı', short: 'Sorgular', component: QueriesPage },
  logs: { label: 'Loglar', short: 'Loglar', component: LogsPage },
  alerts: { label: 'Alarmlar', short: 'Alarmlar', component: AlertsPage },
} satisfies Record<string, { label: string; short: string; component: (props: PageProps) => React.ReactNode }>

type PageKey = keyof typeof pages

const pageKeys = Object.keys(pages) as PageKey[]
const windows = [['15m', '15 dk'], ['1h', '1 saat'], ['24h', '24 saat'], ['168h', '7 gün']] as const
const themes = [['system', 'Sistem'], ['light', 'Açık'], ['dark', 'Koyu']] as const
const shortcut = /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘K' : 'Ctrl K'

export function App() {
  const route = useRoute()
  const [theme, setTheme] = useTheme()
  const paused = usePaused()
  const [searching, setSearching] = useState(false)
  const main = useRef<HTMLElement>(null)
  const scope = {
    service: route.params.service ?? '',
    window: windows.find(([value]) => value === route.params.window)?.[0] ?? '1h',
  }
  const services = useApi<string[]>(apiPath('/services'), 30_000)
  const overview = useApi<Overview>(apiPath('/overview', { window: scope.window }))
  const pageKey = pageKeys.find((key) => key === route.page) ?? 'overview'
  const Page = pages[pageKey].component
  const firing = overview.data?.firing_alerts ?? 0
  const counts: Partial<Record<PageKey, number>> = { errors: overview.data?.open_errors, alerts: firing }

  useEffect(() => {
    document.title = `${firing ? `(${firing}) ` : ''}${pages[pageKey].label} · Watchpost`
  }, [firing, pageKey])

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [pageKey, route.id])

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        if (!document.querySelector('dialog[open]')) setSearching(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const setScope = (change: Partial<{ service: string; window: string }>) => {
    const { endpoint: _, ...rest } = route.params
    const params = 'service' in change ? rest : route.params
    window.location.hash = link(route.page, route.id, { ...params, ...scope, ...change })
  }
  const options = services.data ?? []
  const known = !scope.service || options.includes(scope.service) ? options : [...options, scope.service]

  return (
    <div className="layout">
      <button className="skip" onClick={() => main.current?.focus()}>İçeriğe geç</button>
      <div className="sidebar">
        <a className="brand" href={link('overview', '', scope)}><Eye alarmed={firing > 0} />Watchpost</a>
        <button className="search-button" onClick={() => setSearching(true)}>
          <Icon name="search" /><span>Ara veya git</span><kbd>{shortcut}</kbd>
        </button>
        <nav aria-label="Ana menü">
          <ul>
            {pageKeys.map((key) => (
              <li key={key}>
                <a href={link(key, '', scope)} aria-current={pageKey === key ? 'page' : undefined}>
                  <Icon name={key} />
                  <span className="nav-long">{pages[key].label}</span>
                  <span className="nav-short" aria-hidden="true">{pages[key].short}</span>
                  {!!counts[key] && <span className="count">{counts[key]}</span>}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <label className="theme">
          <span>Tema</span>
          <select value={theme} onChange={(e) => setTheme(e.target.value as Theme)}>
            {themes.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      </div>
      <main ref={main} tabIndex={-1}>
        <header className="toolbar">
          <h1>{pages[pageKey].label}</h1>
          <button className="live" aria-pressed={paused} onClick={() => setPaused(!paused)}
            title={paused ? 'Otomatik yenilemeyi sürdür' : 'Otomatik yenilemeyi duraklat'}>
            <Icon name={paused ? 'play' : 'pause'} />{paused ? 'Duraklatıldı' : 'Canlı'}
          </button>
          <label>
            <span className="visually-hidden">Servis</span>
            <select value={scope.service} onChange={(e) => setScope({ service: e.target.value })}>
              <option value="">Tüm servisler</option>
              {known.map((s) => <option key={s}>{s}</option>)}
            </select>
          </label>
          <Segmented label="Zaman aralığı" value={scope.window} options={windows} onChange={(value) => setScope({ window: value })} />
        </header>
        <ErrorBoundary key={`${pageKey}/${route.id}`}><Page route={route} scope={scope} /></ErrorBoundary>
      </main>
      {searching && (
        <CommandPalette scope={scope} services={options} onClose={() => setSearching(false)}
          pages={pageKeys.map((key) => ({ key, label: pages[key].label }))} />
      )}
      <Toasts />
    </div>
  )
}
