import { apiPath, useApi, type EndpointStats, type Overview, type Point } from '../api'
import { formatAxisTime, formatCount, formatMs, formatPercent } from '../format'
import { LineChart } from '../LineChart'
import { link, type PageProps } from '../route'
import { Badge, Card, Loaded } from '../ui'

function Delta({ now, before, unit, lowerIsBetter }: {
  now: number | null; before: number | null; unit: 'percent' | 'points'; lowerIsBetter?: boolean
}) {
  if (now === null || before === null || (unit === 'percent' && before === 0)) {
    return <span className="muted">önceki dönem yok</span>
  }
  const change = unit === 'points' ? now - before : ((now - before) / before) * 100
  const rounded = Math.round(change * 10) / 10
  const text = `${rounded > 0 ? '▲' : rounded < 0 ? '▼' : '='} ${Math.abs(rounded).toLocaleString('tr-TR')}${unit === 'points' ? ' puan' : '%'}`
  const tone = !lowerIsBetter || rounded === 0 ? 'muted' : rounded < 0 ? 'better' : 'worse'
  return <span className={tone}>{text} <span className="muted">önceki döneme göre</span></span>
}

export function OverviewPage({ route, scope }: PageProps) {
  const endpoint = route.params.endpoint ?? ''
  const overview = useApi<Overview>(apiPath('/overview', { ...scope }))
  const series = useApi<{ bucket_seconds: number; points: Point[] }>(apiPath('/timeseries', { ...scope, endpoint }))
  const stats = useApi<{ endpoints: EndpointStats[] }>(apiPath('/stats', { ...scope }))

  return (
    <>
      <Loaded state={overview}>
        {({ current, previous, open_errors, firing_alerts }) => (
          <div className="tiles">
            <div className="card tile">
              <span>İstek</span><strong>{formatCount(current.total)}</strong>
              <Delta now={current.total} before={previous.total || null} unit="percent" />
            </div>
            <div className="card tile">
              <span>Hata oranı</span><strong>{current.total ? formatPercent(current.error_rate) : '—'}</strong>
              <Delta now={current.total ? current.error_rate : null} before={previous.total ? previous.error_rate : null} unit="points" lowerIsBetter />
            </div>
            <div className="card tile">
              <span>p95 yanıt süresi</span><strong>{formatMs(current.p95_ms)}</strong>
              <Delta now={current.p95_ms} before={previous.p95_ms} unit="percent" lowerIsBetter />
            </div>
            <a className="card tile" href={link('errors', '', { ...scope })}>
              <span>Açık hata grubu</span><strong>{formatCount(open_errors)}</strong>
              <span className="muted">çözülmeyi bekliyor</span>
            </a>
            <a className="card tile" href={link('alerts', '', { ...scope })}>
              <span>Çalan alarm</span><strong>{formatCount(firing_alerts)}</strong>
              {firing_alerts > 0 ? <Badge tone="critical">Alarm var</Badge> : <Badge tone="good">Sorun yok</Badge>}
            </a>
          </div>
        )}
      </Loaded>

      {endpoint && (
        <p className="filter-note">
          Grafikler yalnızca <code>{endpoint}</code> için. <a href={link('overview', '', { ...scope })}>Filtreyi kaldır</a>
        </p>
      )}
      <Loaded state={series}>
        {({ points: all }) => {
          const points = all.length > 2 ? all.slice(0, -1) : all
          const shared = { times: points.map((p) => p.time), formatTime: (t: string) => formatAxisTime(t, scope.window) }
          return (
            <div className="charts">
              <LineChart {...shared} title="İstek sayısı" format={formatCount} minMax={4}
                series={[{ label: 'İstek', color: 'var(--series-1)', values: points.map((p) => p.total) }]} />
              <LineChart {...shared} title="Hata oranı" format={formatPercent} minMax={4}
                series={[{ label: 'Hata oranı', color: 'var(--series-1)', values: points.map((p) => (p.total ? p.error_rate : null)) }]} />
              <div className="wide">
                <LineChart {...shared} title="Yanıt süresi" format={formatMs} minMax={10}
                  series={[
                    { label: 'p50', color: 'var(--series-1)', values: points.map((p) => p.p50_ms) },
                    { label: 'p95', color: 'var(--series-2)', values: points.map((p) => p.p95_ms) },
                  ]} />
              </div>
            </div>
          )
        }}
      </Loaded>

      <Card title="Endpoint'ler">
        <Loaded state={stats} empty="Bu aralıkta istek yok." isEmpty={(d) => d.endpoints.length === 0}>
          {({ endpoints }) => (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Endpoint</th><th>Servis</th><th className="num">İstek</th><th className="num">Hata oranı</th>
                    <th className="num">p50</th><th className="num">p95</th><th className="num">p99</th>
                  </tr>
                </thead>
                <tbody>
                  {endpoints.map((e) => (
                    <tr key={`${e.service} ${e.endpoint}`}>
                      <td><a href={link('overview', '', { ...scope, service: e.service, endpoint: e.endpoint })}><code>{e.endpoint}</code></a></td>
                      <td>{e.service}</td>
                      <td className="num">{formatCount(e.total)}</td>
                      <td className="num">{e.errors > 0 ? <Badge tone={e.error_rate >= 5 ? 'critical' : 'warning'}>{formatPercent(e.error_rate)}</Badge> : formatPercent(0)}</td>
                      <td className="num">{formatMs(e.p50_ms)}</td>
                      <td className="num">{formatMs(e.p95_ms)}</td>
                      <td className="num">{formatMs(e.p99_ms)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Loaded>
      </Card>
    </>
  )
}
