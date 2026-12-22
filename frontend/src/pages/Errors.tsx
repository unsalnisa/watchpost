import { useState } from 'react'
import { apiPath, send, useApi, type ErrorDetail, type ErrorGroup } from '../api'
import { formatAgo, formatCount, formatDateTime } from '../format'
import { Icon } from '../icons'
import { link, type PageProps } from '../route'
import { parseStack } from '../stack'
import { showToast } from '../toast'
import { Badge, Highlight, Loaded, Meter, Panel, Segmented, sortBy, SortHeader, useSort } from '../ui'

const typeLabels: Record<string, string> = { error: 'Error', panic: 'Panic', http: 'HTTP' }
const statuses = [['open', 'Open'], ['resolved', 'Resolved'], ['all', 'All']] as const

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
      showToast(resolved ? 'Error marked as resolved.' : 'Error reopened.',
        undoable ? { label: 'Undo', run: () => void change(id, !resolved, false) } : undefined)
    } catch (err) {
      showToast(`Could not change the status: ${err instanceof Error ? err.message : String(err)}`)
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
  const needle = query.toLowerCase()

  return (
    <Panel
      title="Error groups"
      action={
        <div className="row">
          <input type="search" placeholder="Search errors or endpoints" aria-label="Search errors or endpoints" value={text} onChange={(e) => setText(e.target.value)} />
          <Segmented label="Status" value={status} options={statuses}
            onChange={(value) => { window.location.hash = link('errors', '', { ...scope, status: value }) }} />
        </div>
      }
    >
      <Loaded state={errors} isEmpty={(d) => d.length === 0}
        empty={status === 'open' ? 'No open errors. New errors will appear here.' : 'No errors in this list.'}>
        {(groups) => {
          const found = groups.filter((g) => `${g.title} ${g.last_message} ${g.method} ${g.endpoint}`.toLowerCase().includes(needle))
          const rows = sortBy(found, sort, (g, key) => (key === 'count' ? g.count : Date.parse(g[key])))
          const most = Math.max(1, ...groups.map((g) => g.count))
          if (rows.length === 0) return <div className="empty">No errors match “{query}”.</div>
          return (
            <div className="table-scroll">
              <table className="stack">
                <thead>
                  <tr>
                    <th>Error</th><th>Service</th>
                    <SortHeader sort={sort} name="count" numeric>Count</SortHeader>
                    <SortHeader sort={sort} name="first_seen">First seen</SortHeader>
                    <SortHeader sort={sort} name="last_seen">Last seen</SortHeader>
                    <th><span className="visually-hidden">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((g) => (
                    <tr key={g.id}>
                      <td className="primary-cell">
                        <a href={link('errors', String(g.id), { ...scope })}><Highlight text={g.title} query={query} /></a>
                        <div className="muted small">
                          {typeLabels[g.type] ?? g.type} · <code><Highlight text={`${g.method} ${g.endpoint}`} query={query} /></code>
                          {status === 'all' && g.resolved_at && ' · Resolved'}
                        </div>
                      </td>
                      <td data-label="Service">{g.service}</td>
                      <td data-label="Count" className="num metered">{formatCount(g.count)}<Meter ratio={g.count / most} /></td>
                      <td data-label="First seen" className="nowrap" title={formatDateTime(g.first_seen)}>{formatAgo(g.first_seen)}</td>
                      <td data-label="Last seen" className="nowrap" title={formatDateTime(g.last_seen)}>{formatAgo(g.last_seen)}</td>
                      <td className="actions">
                        <button disabled={busy} aria-label={`${g.title}: ${g.resolved_at ? 'reopen' : 'mark as resolved'}`}
                          onClick={() => change(g.id, !g.resolved_at)}>{g.resolved_at ? 'Reopen' : 'Resolve'}</button>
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
      <a className="back" href={link('errors', '', { ...scope })}><Icon name="back" />All errors</a>
      <Loaded state={detail}>
        {(e) => (
          <>
            <section className="detail-head">
              <div>
                {e.resolved_at ? <Badge tone="good">Resolved</Badge> : <Badge tone="critical">{typeLabels[e.type] ?? 'Open'}</Badge>}
                <h2 className="headline">{e.last_message}</h2>
              </div>
              <button className="primary" disabled={busy} onClick={() => change(e.id, !e.resolved_at)}>
                {e.resolved_at ? 'Reopen' : 'Mark as resolved'}
              </button>
              <dl className="facts">
                <div><dt>Service</dt><dd>{e.service}</dd></div>
                <div><dt>Endpoint</dt><dd><code>{e.method} {e.endpoint}</code></dd></div>
                <div><dt>Total</dt><dd>{formatCount(e.count)} {e.count === 1 ? 'time' : 'times'}</dd></div>
                <div><dt>First seen</dt><dd title={formatDateTime(e.first_seen)}>{formatAgo(e.first_seen)}</dd></div>
                <div><dt>Last seen</dt><dd title={formatDateTime(e.last_seen)}>{formatAgo(e.last_seen)}</dd></div>
              </dl>
            </section>
            {e.stack && <Stack stack={e.stack} />}
            <Panel title="Recent occurrences">
              <div className="table-scroll">
                <table className="stack">
                  <thead><tr><th>Message</th><th>Time</th><th>Trace</th></tr></thead>
                  <tbody>
                    {e.recent.map((r) => (
                      <tr key={r.event_id}>
                        <td className="primary-cell">{r.message}</td>
                        <td data-label="Time" className="nowrap">{formatDateTime(r.timestamp)}</td>
                        <td data-label="Trace" className="nowrap">{r.trace_id ? <a href={link('traces', r.trace_id, { ...scope })}>View request</a> : <span className="muted">None</span>}</td>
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
      () => showToast('Stack trace copied.'),
      () => showToast('Could not copy. You can select the text in the raw view.'),
    )
  }
  return (
    <Panel
      title="Stack trace"
      action={
        <div className="row">
          {frames.length > 0 && (
            <Segmented label="View" value={view} onChange={setView}
              options={[['own', `Your code (${own.length})`], ['all', `All (${frames.length})`], ['raw', 'Raw']]} />
          )}
          <button onClick={copy}><Icon name="copy" />Copy</button>
        </div>
      }
    >
      {view === 'raw' ? <pre>{stack}</pre> : shown.length === 0 ? <div className="empty">No frames from your code.</div> : (
        <ol className="frames">
          {shown.map((f, i) => (
            <li key={`${i}-${f.location}`} className={f.own ? 'own' : undefined}><code>{f.name}</code><code className="muted">{f.location}</code></li>
          ))}
        </ol>
      )}
    </Panel>
  )
}
