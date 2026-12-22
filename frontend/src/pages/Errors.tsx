import { useState } from 'react'
import { apiPath, send, useApi, type ErrorDetail, type ErrorGroup } from '../api'
import { formatAgo, formatCount, formatDateTime } from '../format'
import { Icon } from '../icons'
import { link, type PageProps } from '../route'
import { parseStack } from '../stack'
import { showToast } from '../toast'
import { Badge, Highlight, Loaded, Meter, Panel, Segmented, sortBy, SortHeader, useSort } from '../ui'

const typeLabels: Record<string, string> = { error: 'Hata', panic: 'Çökme', http: 'HTTP' }
const statuses = [['open', 'Açık'], ['resolved', 'Çözüldü'], ['all', 'Tümü']] as const

export function ErrorsPage(props: PageProps) {
  return props.route.id ? <Detail key={props.route.id} {...props} /> : <List {...props} />
}

function useStatusChange(reload: () => void) {
  const [busy, setBusy] = useState(false)
  const change = async (id: number, resolved: boolean, undoable = true) => {
    setBusy(true)
    try {
      await send('PATCH', `/errors/${id}`, { status: resolved ? 'resolved' : 'open' })
      reload()
      showToast(resolved ? 'Hata çözüldü olarak işaretlendi.' : 'Hata yeniden açıldı.',
        undoable ? { label: 'Geri al', run: () => void change(id, !resolved, false) } : undefined)
    } catch (err) {
      showToast(`Durum değiştirilemedi: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBusy(false)
    }
  }
  return { busy, change }
}

type ErrorKey = 'count' | 'last_seen' | 'first_seen'

function List({ route, scope }: PageProps) {
  const status = statuses.find(([value]) => value === route.params.status)?.[0] ?? 'open'
  const errors = useApi<ErrorGroup[]>(apiPath('/errors', { service: scope.service, status }))
  const { busy, change } = useStatusChange(errors.reload)
  const [text, setText] = useState('')
  const sort = useSort<ErrorKey>('last_seen')
  const query = text.trim()
  const needle = query.toLocaleLowerCase('tr')

  return (
    <Panel
      title="Hata grupları"
      action={
        <div className="row">
          <input type="search" placeholder="Hata veya endpoint ara" aria-label="Hata veya endpoint ara" value={text} onChange={(e) => setText(e.target.value)} />
          <Segmented label="Durum" value={status} options={statuses}
            onChange={(value) => { window.location.hash = link('errors', '', { ...scope, status: value }) }} />
        </div>
      }
    >
      <Loaded state={errors} isEmpty={(d) => d.length === 0}
        empty={status === 'open' ? 'Açık hata yok. Yeni bir hata gelirse burada görünür.' : 'Bu listede hata yok.'}>
        {(groups) => {
          const found = groups.filter((g) => `${g.title} ${g.last_message} ${g.method} ${g.endpoint}`.toLocaleLowerCase('tr').includes(needle))
          const rows = sortBy(found, sort, (g, key) => (key === 'count' ? g.count : Date.parse(g[key])))
          const most = Math.max(1, ...groups.map((g) => g.count))
          if (rows.length === 0) return <div className="empty">“{query}” ile eşleşen hata yok.</div>
          return (
            <div className="table-scroll">
              <table className="stack">
                <thead>
                  <tr>
                    <th>Hata</th><th>Servis</th>
                    <SortHeader sort={sort} name="count" numeric>Sayı</SortHeader>
                    <SortHeader sort={sort} name="first_seen">İlk görülme</SortHeader>
                    <SortHeader sort={sort} name="last_seen">Son görülme</SortHeader>
                    <th><span className="visually-hidden">İşlem</span></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((g) => (
                    <tr key={g.id}>
                      <td className="primary-cell">
                        <a href={link('errors', String(g.id), { ...scope })}><Highlight text={g.title} query={query} /></a>
                        <div className="muted small">
                          {typeLabels[g.type] ?? g.type} · <code><Highlight text={`${g.method} ${g.endpoint}`} query={query} /></code>
                          {status === 'all' && g.resolved_at && ' · Çözüldü'}
                        </div>
                      </td>
                      <td data-label="Servis">{g.service}</td>
                      <td data-label="Sayı" className="num metered">{formatCount(g.count)}<Meter ratio={g.count / most} /></td>
                      <td data-label="İlk görülme" className="nowrap" title={formatDateTime(g.first_seen)}>{formatAgo(g.first_seen)}</td>
                      <td data-label="Son görülme" className="nowrap" title={formatDateTime(g.last_seen)}>{formatAgo(g.last_seen)}</td>
                      <td className="actions">
                        <button disabled={busy} aria-label={`${g.title}: ${g.resolved_at ? 'yeniden aç' : 'çözüldü olarak işaretle'}`}
                          onClick={() => change(g.id, !g.resolved_at)}>{g.resolved_at ? 'Yeniden aç' : 'Çözüldü'}</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        }}
      </Loaded>
    </Panel>
  )
}

function Detail({ route, scope }: PageProps) {
  const detail = useApi<ErrorDetail>(apiPath(`/errors/${encodeURIComponent(route.id)}`))
  const { busy, change } = useStatusChange(detail.reload)
  return (
    <>
      <a className="back" href={link('errors', '', { ...scope })}><Icon name="back" />Tüm hatalar</a>
      <Loaded state={detail}>
        {(e) => (
          <>
            <section className="detail-head">
              <div>
                {e.resolved_at ? <Badge tone="good">Çözüldü</Badge> : <Badge tone="critical">{typeLabels[e.type] ?? 'Açık'}</Badge>}
                <h2 className="headline">{e.last_message}</h2>
              </div>
              <button className="primary" disabled={busy} onClick={() => change(e.id, !e.resolved_at)}>
                {e.resolved_at ? 'Yeniden aç' : 'Çözüldü olarak işaretle'}
              </button>
              <dl className="facts">
                <div><dt>Servis</dt><dd>{e.service}</dd></div>
                <div><dt>Endpoint</dt><dd><code>{e.method} {e.endpoint}</code></dd></div>
                <div><dt>Toplam</dt><dd>{formatCount(e.count)} kez</dd></div>
                <div><dt>İlk görülme</dt><dd title={formatDateTime(e.first_seen)}>{formatAgo(e.first_seen)}</dd></div>
                <div><dt>Son görülme</dt><dd title={formatDateTime(e.last_seen)}>{formatAgo(e.last_seen)}</dd></div>
              </dl>
            </section>
            {e.stack && <Stack stack={e.stack} />}
            <Panel title="Son örnekler">
              <div className="table-scroll">
                <table className="stack">
                  <thead><tr><th>Mesaj</th><th>Zaman</th><th>İz</th></tr></thead>
                  <tbody>
                    {e.recent.map((r) => (
                      <tr key={r.event_id}>
                        <td className="primary-cell">{r.message}</td>
                        <td data-label="Zaman" className="nowrap">{formatDateTime(r.timestamp)}</td>
                        <td data-label="İz" className="nowrap">{r.trace_id ? <a href={link('traces', r.trace_id, { ...scope })}>İsteği incele</a> : <span className="muted">Yok</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          </>
        )}
      </Loaded>
    </>
  )
}

function Stack({ stack }: { stack: string }) {
  const frames = parseStack(stack)
  const own = frames.filter((f) => f.own)
  const [view, setView] = useState<'own' | 'all' | 'raw'>(own.length > 0 ? 'own' : frames.length > 0 ? 'all' : 'raw')
  const shown = view === 'own' ? own : frames
  const copy = () => {
    navigator.clipboard.writeText(stack).then(
      () => showToast('Stack trace kopyalandı.'),
      () => showToast('Kopyalanamadı. Ham görünümden elle seçebilirsin.'),
    )
  }
  return (
    <Panel
      title="Stack trace"
      action={
        <div className="row">
          {frames.length > 0 && (
            <Segmented label="Görünüm" value={view} onChange={setView}
              options={[['own', `Uygulama kodu (${own.length})`], ['all', `Tümü (${frames.length})`], ['raw', 'Ham']]} />
          )}
          <button onClick={copy}><Icon name="copy" />Kopyala</button>
        </div>
      }
    >
      {view === 'raw' ? <pre>{stack}</pre> : shown.length === 0 ? <div className="empty">Uygulama koduna ait satır yok.</div> : (
        <ol className="frames">
          {shown.map((f, i) => (
            <li key={`${i}-${f.location}`} className={f.own ? 'own' : undefined}><code>{f.name}</code><code className="muted">{f.location}</code></li>
          ))}
        </ol>
      )}
    </Panel>
  )
}
