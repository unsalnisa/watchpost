import { apiPath, useApi, type Overview } from './api'
import { AlertsPage } from './pages/Alerts'
import { ErrorsPage } from './pages/Errors'
import { LogsPage } from './pages/Logs'
import { OverviewPage } from './pages/Overview'
import { QueriesPage } from './pages/Queries'
import { TracesPage } from './pages/Traces'
import { link, useRoute, type PageProps } from './route'

const pages: Record<string, { label: string; component: (props: PageProps) => React.ReactNode }> = {
  overview: { label: 'Genel bakış', component: OverviewPage },
  errors: { label: 'Hatalar', component: ErrorsPage },
  traces: { label: 'İzler', component: TracesPage },
  queries: { label: 'Veritabanı', component: QueriesPage },
  logs: { label: 'Loglar', component: LogsPage },
  alerts: { label: 'Alarmlar', component: AlertsPage },
}

const windows = [['15m', '15 dk'], ['1h', '1 saat'], ['24h', '24 saat'], ['168h', '7 gün']] as const

export function App() {
  const route = useRoute()
  const scope = {
    service: route.params.service ?? '',
    window: windows.some(([value]) => value === route.params.window) ? route.params.window! : '1h',
  }
  const services = useApi<string[]>(apiPath('/services'), 30_000)
  const overview = useApi<Overview>(apiPath('/overview', { window: scope.window }))
  const page = pages[route.page] ?? pages.overview!
  const Page = page.component

  const setScope = (change: Partial<typeof scope>) => {
    const { endpoint: _, ...rest } = route.params
    const params = 'service' in change ? rest : route.params
    window.location.hash = link(route.page, route.id, { ...params, ...scope, ...change })
  }
  const counts: Record<string, number | undefined> = {
    errors: overview.data?.open_errors,
    alerts: overview.data?.firing_alerts,
  }
  const options = services.data ?? []
  const known = !scope.service || options.includes(scope.service) ? options : [...options, scope.service]

  return (
    <div className="layout">
      <nav className="sidebar" aria-label="Ana menü">
        <a className="brand" href={link('overview', '', scope)}><img src="/favicon.svg" alt="" width="24" height="24" />Gözcü</a>
        <ul>
          {Object.entries(pages).map(([key, { label }]) => (
            <li key={key}>
              <a href={link(key, '', scope)} aria-current={page === pages[key] ? 'page' : undefined}>
                {label}
                {!!counts[key] && <span className="count">{counts[key]}</span>}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <main>
        <header className="toolbar">
          <h1>{page.label}</h1>
          <label>
            <span className="visually-hidden">Servis</span>
            <select value={scope.service} onChange={(e) => setScope({ service: e.target.value })}>
              <option value="">Tüm servisler</option>
              {known.map((s) => <option key={s}>{s}</option>)}
            </select>
          </label>
          <div className="segmented" role="group" aria-label="Zaman aralığı">
            {windows.map(([value, label]) => (
              <button key={value} aria-pressed={scope.window === value} onClick={() => setScope({ window: value })}>{label}</button>
            ))}
          </div>
        </header>
        <Page route={route} scope={scope} />
      </main>
    </div>
  )
}
