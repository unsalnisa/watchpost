import { Fragment, useEffect, useState } from 'react'
import { apiPath, useApi, type LogEntry } from '../api'
import { formatDateTime } from '../format'
import { link, type PageProps } from '../route'
import { Attributes, Badge, Card, Loaded } from '../ui'

const levels = {
  debug: { label: 'Debug', tone: 'neutral' },
  info: { label: 'Bilgi', tone: 'neutral' },
  warn: { label: 'Uyarı', tone: 'warning' },
  error: { label: 'Hata', tone: 'critical' },
} as const

export function LogsPage({ route, scope }: PageProps) {
  const level = route.params.level ?? ''
  const query = route.params.q ?? ''
  const [text, setText] = useState(query)
  const logs = useApi<LogEntry[]>(apiPath('/logs', { ...scope, level, q: query, limit: '200' }))

  useEffect(() => setText(query), [query])
  useEffect(() => {
    if (text === query) return
    const timer = window.setTimeout(() => {
      window.location.replace(link('logs', '', { ...scope, level, q: text }))
    }, 300)
    return () => window.clearTimeout(timer)
  }, [text, query, level, scope.service, scope.window])

  return (
    <Card
      title="Loglar"
      action={
        <div className="row">
          <input type="search" placeholder="Mesajda ara" aria-label="Mesajda ara" value={text} onChange={(e) => setText(e.target.value)} />
          <select aria-label="Seviye" value={level}
            onChange={(e) => { window.location.hash = link('logs', '', { ...scope, q: text, level: e.target.value }) }}>
            <option value="">Tüm seviyeler</option>
            {Object.entries(levels).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
      }
    >
      <Loaded state={logs} empty="Eşleşen log yok." isEmpty={(d) => d.length === 0}>
        {(entries) => <LogTable logs={entries} traceLink={(id) => link('traces', id, { ...scope })} />}
      </Loaded>
    </Card>
  )
}

export function LogTable({ logs, traceLink }: { logs: LogEntry[]; traceLink?: (id: string) => string }) {
  const [open, setOpen] = useState<number | null>(null)
  return (
    <div className="table-scroll">
      <table>
        <thead><tr><th>Zaman</th><th>Seviye</th><th>Servis</th><th>Mesaj</th>{traceLink && <th>İz</th>}</tr></thead>
        <tbody>
          {logs.map((l) => {
            const level = levels[l.level as keyof typeof levels] ?? levels.info
            const expandable = Object.keys(l.attributes).length > 0
            return (
              <Fragment key={l.id}>
                <tr>
                  <td className="nowrap">{formatDateTime(l.timestamp)}</td>
                  <td><Badge tone={level.tone}>{level.label}</Badge></td>
                  <td>{l.service}</td>
                  <td>
                    {expandable
                      ? <button className="plain" aria-expanded={open === l.id} onClick={() => setOpen(open === l.id ? null : l.id)}>{l.message}</button>
                      : l.message}
                  </td>
                  {traceLink && <td>{l.trace_id ? <a href={traceLink(l.trace_id)}>Aç</a> : <span className="muted">—</span>}</td>}
                </tr>
                {open === l.id && <tr className="expanded"><td colSpan={traceLink ? 5 : 4}><Attributes values={l.attributes} /></td></tr>}
              </Fragment>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
