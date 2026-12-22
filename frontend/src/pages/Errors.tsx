import { useState } from 'react'
import { apiPath, send, useApi, type ErrorDetail, type ErrorGroup } from '../api'
import { formatAgo, formatCount, formatDateTime } from '../format'
import { link, type PageProps } from '../route'
import { Badge, Card, Loaded } from '../ui'

const typeLabels: Record<string, string> = { error: 'Hata', panic: 'Çökme', http: 'HTTP' }

export function ErrorsPage(props: PageProps) {
  return props.route.id ? <Detail key={props.route.id} {...props} /> : <List {...props} />
}

function List({ route, scope }: PageProps) {
  const status = ['resolved', 'all'].includes(route.params.status ?? '') ? route.params.status! : 'open'
  const errors = useApi<ErrorGroup[]>(apiPath('/errors', { service: scope.service, status }))
  return (
    <Card
      title="Hata grupları"
      action={
        <div className="segmented" role="group" aria-label="Durum">
          {[['open', 'Açık'], ['resolved', 'Çözüldü'], ['all', 'Tümü']].map(([value, label]) => (
            <button key={value} aria-pressed={status === value}
              onClick={() => { window.location.hash = link('errors', '', { ...scope, status: value }) }}>{label}</button>
          ))}
        </div>
      }
    >
      <Loaded state={errors} empty="Bu listede hata yok." isEmpty={(d) => d.length === 0}>
        {(groups) => (
          <div className="table-scroll">
            <table>
              <thead><tr><th>Hata</th><th>Servis</th><th>Durum</th><th className="num">Sayı</th><th>Son görülme</th></tr></thead>
              <tbody>
                {groups.map((g) => (
                  <tr key={g.id}>
                    <td>
                      <a href={link('errors', String(g.id), { ...scope })}>{g.title}</a>
                      <div className="muted small">{typeLabels[g.type] ?? g.type} · <code>{g.method} {g.endpoint}</code></div>
                    </td>
                    <td>{g.service}</td>
                    <td>{g.resolved_at ? <Badge tone="good">Çözüldü</Badge> : <Badge tone="critical">Açık</Badge>}</td>
                    <td className="num">{formatCount(g.count)}</td>
                    <td title={formatDateTime(g.last_seen)}>{formatAgo(g.last_seen)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Loaded>
    </Card>
  )
}

function Detail({ route, scope }: PageProps) {
  const detail = useApi<ErrorDetail>(apiPath(`/errors/${encodeURIComponent(route.id)}`))
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)

  const setStatus = async (status: string) => {
    setBusy(true)
    setProblem('')
    try {
      await send('PATCH', `/errors/${route.id}`, { status })
      detail.reload()
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <p><a href={link('errors', '', { ...scope })}>← Tüm hatalar</a></p>
      {problem && <p className="notice" role="alert">Durum değiştirilemedi: {problem}</p>}
      <Loaded state={detail}>
        {(e) => (
          <>
            <Card
              title={e.last_message}
              action={
                <button className="primary" disabled={busy} onClick={() => setStatus(e.resolved_at ? 'open' : 'resolved')}>
                  {e.resolved_at ? 'Yeniden aç' : 'Çözüldü olarak işaretle'}
                </button>
              }
            >
              <dl className="facts">
                <div><dt>Durum</dt><dd>{e.resolved_at ? <Badge tone="good">Çözüldü</Badge> : <Badge tone="critical">Açık</Badge>}</dd></div>
                <div><dt>Servis</dt><dd>{e.service}</dd></div>
                <div><dt>Endpoint</dt><dd><code>{e.method} {e.endpoint}</code></dd></div>
                <div><dt>Toplam</dt><dd>{formatCount(e.count)}</dd></div>
                <div><dt>İlk görülme</dt><dd>{formatDateTime(e.first_seen)}</dd></div>
                <div><dt>Son görülme</dt><dd>{formatDateTime(e.last_seen)}</dd></div>
              </dl>
            </Card>
            {e.stack && <Card title="Stack trace"><pre>{e.stack}</pre></Card>}
            <Card title="Son örnekler">
              <div className="table-scroll">
                <table>
                  <thead><tr><th>Zaman</th><th>Mesaj</th><th>İz</th></tr></thead>
                  <tbody>
                    {e.recent.map((r) => (
                      <tr key={r.event_id}>
                        <td className="nowrap">{formatDateTime(r.timestamp)}</td>
                        <td>{r.message}</td>
                        <td>{r.trace_id ? <a href={link('traces', r.trace_id, { ...scope })}>Aç</a> : <span className="muted">—</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </>
        )}
      </Loaded>
    </>
  )
}
