import { useState, type ReactNode } from 'react'
import {
  apiPath, useApi, type AlertRule, type EndpointStats, type ErrorGroup, type Incident, type Overview, type Point, type Summary,
} from '../api'
import { formatAgo, formatAxisTime, formatCount, formatDuration, formatMetric, formatMs, formatPercent, metricLabels } from '../format'
import { LineChart, type Band } from '../LineChart'
import { link, type PageProps } from '../route'
import { Loaded, Meter, Panel, sortBy, SortHeader, useSort } from '../ui'

function Delta({ now, before, unit, lowerIsBetter }: {
  now: number | null; before: number | null; unit: 'percent' | 'points'; lowerIsBetter?: boolean
}) {
  if (now === null || before === null || (unit === 'percent' && before === 0)) return <>Karşılaştırılacak önceki dönem yok</>
  const change = unit === 'points' ? now - before : ((now - before) / before) * 100
  const rounded = Math.round(change * 10) / 10
  if (rounded === 0) return <>Önceki dönemle aynı</>
  const amount = Math.abs(rounded).toLocaleString('tr-TR')
  const text = `${rounded > 0 ? '▲' : '▼'} ${unit === 'points' ? `${amount} puan` : `%${amount}`}`
  const tone = !lowerIsBetter ? undefined : rounded < 0 ? 'better' : 'worse'
  return <><span className={tone}>{text}</span> önceki döneme göre</>
}

export function OverviewPage({ route, scope }: PageProps) {
  const endpoint = route.params.endpoint ?? ''
  const overview = useApi<Overview>(apiPath('/overview', { ...scope }))
  const series = useApi<{ bucket_seconds: number; points: Point[] }>(apiPath('/timeseries', { ...scope, endpoint }))
  const stats = useApi<{ endpoints: EndpointStats[] }>(apiPath('/stats', { ...scope }))
  const rules = useApi<AlertRule[]>(apiPath('/alerts/rules'))
  const incidents = useApi<Incident[]>(apiPath('/alerts/incidents'))
  const errors = useApi<ErrorGroup[]>(apiPath('/errors', { service: scope.service, status: 'open' }))
  const selected = stats.data?.endpoints.find((e) => e.endpoint === endpoint && (!scope.service || e.service === scope.service))
  const relevant = (incidents.data ?? []).filter((i) =>
    (!scope.service || i.service === scope.service) && (!endpoint || !i.endpoint || i.endpoint === endpoint))

  return (
    <>
      {endpoint ? (
        <div className="focus-bar">
          <p><span className="muted">{scope.service || 'Tüm servisler'}</span> <code>{endpoint}</code></p>
          <a className="button" href={link('alerts', '', { ...scope, endpoint, new: '1' })}>Alarm kur</a>
          <a className="button" href={link('overview', '', { ...scope })}>Filtreyi kaldır</a>
        </div>
      ) : (
        <Loaded state={rules}>
          {(list) => (
            <Situation
              scope={scope} errors={errors.data} incidents={incidents.data ?? []}
              firing={list.filter((r) => r.enabled && r.firing && (!scope.service || r.service === scope.service))}
              watching={list.filter((r) => r.enabled && (!scope.service || r.service === scope.service)).length}
            />
          )}
        </Loaded>
      )}
      <Loaded state={series}>
        {({ points }) => (
          <Charts points={points} window={scope.window} incidents={relevant}
            overview={endpoint ? undefined : overview.data} endpoint={selected} />
        )}
      </Loaded>
      <Panel title="Endpoint'ler">
        <Loaded state={stats} empty="Bu aralıkta istek yok." isEmpty={(d) => d.endpoints.length === 0}>
          {({ endpoints }) => <Endpoints endpoints={endpoints} scope={scope} active={endpoint} />}
        </Loaded>
      </Panel>
    </>
  )
}

function Situation({ scope, firing, watching, incidents, errors }: {
  scope: PageProps['scope']
  firing: AlertRule[]
  watching: number
  incidents: Incident[]
  errors: ErrorGroup[] | undefined
}) {
  const headline = firing.length > 0
    ? `${firing.length} alarm çalıyor`
    : watching > 0 ? 'Alarm yok, sınırlar aşılmadı' : 'Henüz alarm kuralı yok'
  const recent = errors?.slice(0, 3) ?? []
  return (
    <section className={firing.length > 0 ? 'situation situation-alarmed' : 'situation'} aria-label="Şu anki durum">
      <div>
        <h2 className="headline">{headline}</h2>
        {firing.length > 0 ? (
          <ul className="attention">
            {firing.map((rule) => {
              const incident = incidents.find((i) => i.rule_id === rule.id && !i.resolved_at)
              return (
                <li key={rule.id}>
                  <a href={link('overview', '', { ...scope, service: rule.service, endpoint: rule.endpoint })}>{rule.name}</a>
                  <span className="muted small">
                    {metricLabels[rule.metric] ?? rule.metric} {incident && `${formatMetric(rule.metric, incident.value)} ölçüldü, `}
                    sınır {formatMetric(rule.metric, rule.threshold)}{incident && ` · süre ${formatDuration(incident.started_at, null)}`}
                  </span>
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="muted">
            {watching > 0
              ? `${watching} kural izleniyor.`
              : <>Sınır aşılınca haber almak için <a href={link('alerts', '', { ...scope, new: '1' })}>ilk kuralı ekle</a>.</>}
          </p>
        )}
      </div>
      <div>
        <h3>Son açık hatalar</h3>
        {errors && recent.length === 0 && <p className="muted">Açık hata yok.</p>}
        <ul className="attention">
          {recent.map((e) => (
            <li key={e.id}>
              <a className="clip" href={link('errors', String(e.id), { ...scope })}>{e.last_message}</a>
              <span className="muted small">{e.service} · {formatCount(e.count)} kez · {formatAgo(e.last_seen)}</span>
            </li>
          ))}
        </ul>
        {errors && errors.length > recent.length && (
          <a className="small" href={link('errors', '', { ...scope })}>{errors.length} açık hatanın tümü</a>
        )}
      </div>
    </section>
  )
}

function Charts({ points: all, window, incidents, overview, endpoint }: {
  points: Point[]
  window: string
  incidents: Incident[]
  overview: Overview | undefined
  endpoint: EndpointStats | undefined
}) {
  const [active, setActive] = useState<number | null>(null)
  const points = all.length > 2 ? all.slice(0, -1) : all
  const current: Pick<Summary, 'total' | 'error_rate' | 'p95_ms'> | undefined = overview?.current ?? endpoint
  const previous = overview?.previous
  const bands = (metrics: string[]): Band[] => incidents
    .filter((i) => metrics.includes(i.metric))
    .map((i) => ({ from: Date.parse(i.started_at), to: i.resolved_at ? Date.parse(i.resolved_at) : Date.now() }))
  const note = (delta: ReactNode) => (previous ? delta : 'Seçili aralıkta')
  const shared = { times: points.map((p) => p.time), formatTime: (t: string) => formatAxisTime(t, window), active, onActive: setActive }

  return (
    <div className="charts">
      <LineChart {...shared} title="İstek" format={formatCount} minMax={4} bands={bands(['request_count'])}
        value={current ? formatCount(current.total) : '—'}
        note={note(<Delta now={current?.total ?? null} before={previous?.total || null} unit="percent" />)}
        series={[{ label: 'İstek', color: 'var(--series-1)', values: points.map((p) => p.total) }]} />
      <LineChart {...shared} title="Hata oranı" format={formatPercent} minMax={4} bands={bands(['error_rate'])}
        value={current?.total ? formatPercent(current.error_rate) : '—'}
        note={note(<Delta now={current?.total ? current.error_rate : null} before={previous?.total ? previous.error_rate : null} unit="points" lowerIsBetter />)}
        series={[{ label: 'Hata oranı', color: 'var(--series-1)', values: points.map((p) => (p.total ? p.error_rate : null)) }]} />
      <LineChart {...shared} title="p95 yanıt süresi" format={formatMs} minMax={10} bands={bands(['p95_ms', 'p99_ms'])}
        value={formatMs(current?.p95_ms)}
        note={note(<Delta now={current?.p95_ms ?? null} before={previous?.p95_ms ?? null} unit="percent" lowerIsBetter />)}
        series={[
          { label: 'p50', color: 'var(--series-1)', values: points.map((p) => p.p50_ms) },
          { label: 'p95', color: 'var(--series-2)', values: points.map((p) => p.p95_ms) },
        ]} />
    </div>
  )
}

type EndpointKey = 'endpoint' | 'total' | 'error_rate' | 'p50_ms' | 'p95_ms' | 'p99_ms'

function Endpoints({ endpoints, scope, active }: { endpoints: EndpointStats[]; scope: PageProps['scope']; active: string }) {
  const sort = useSort<EndpointKey>('total')
  const rows = sortBy(endpoints, sort, (row, key) => row[key])
  const busiest = Math.max(...endpoints.map((e) => e.total))
  return (
    <div className="table-scroll">
      <table className="stack">
        <thead>
          <tr>
            <SortHeader sort={sort} name="endpoint">Endpoint</SortHeader>
            <th>Servis</th>
            <SortHeader sort={sort} name="total" numeric>İstek</SortHeader>
            <SortHeader sort={sort} name="error_rate" numeric>Hata oranı</SortHeader>
            <SortHeader sort={sort} name="p50_ms" numeric>p50</SortHeader>
            <SortHeader sort={sort} name="p95_ms" numeric>p95</SortHeader>
            <SortHeader sort={sort} name="p99_ms" numeric>p99</SortHeader>
          </tr>
        </thead>
        <tbody>
          {rows.map((e) => (
            <tr key={`${e.service} ${e.endpoint}`} aria-current={active === e.endpoint || undefined}>
              <td className="primary-cell"><a href={link('overview', '', { ...scope, service: e.service, endpoint: e.endpoint })}><code>{e.endpoint}</code></a></td>
              <td data-label="Servis">{e.service}</td>
              <td data-label="İstek" className="num metered">{formatCount(e.total)}<Meter ratio={e.total / busiest} /></td>
              <td data-label="Hata oranı" className="num metered">{formatPercent(e.error_rate)}<Meter ratio={e.error_rate / 20} tone={e.error_rate >= 5 ? 'critical' : 'warning'} /></td>
              <td data-label="p50" className="num">{formatMs(e.p50_ms)}</td>
              <td data-label="p95" className="num">{formatMs(e.p95_ms)}</td>
              <td data-label="p99" className="num">{formatMs(e.p99_ms)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
