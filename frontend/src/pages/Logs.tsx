import { Fragment, useEffect, useState } from 'react'
import { apiPath, useApi, type LogEntry } from '../api'
import { formatDateTime } from '../format'
import { link, type PageProps } from '../route'
import { Attributes, Badge, Highlight, Loaded, Panel, Segmented } from '../ui'

const LIMIT = 200

const levels = {
  debug: { label: 'Debug', tone: 'neutral' },
  info: { label: 'Bilgi', tone: 'neutral' },
  warn: { label: 'Uyarı', tone: 'warning' },
  error: { label: 'Hata', tone: 'critical' },
} as const

const levelOptions = [['', 'Tümü'], ['error', 'Hata'], ['warn', 'Uyarı'], ['info', 'Bilgi'], ['debug', 'Debug']] as const

export function LogsPage({ route, scope }: PageProps) {
  const level = levelOptions.find(([value]) => value === route.params.level)?.[0] ?? ''
  const query = route.params.q ?? ''
  const [text, setText] = useState(query)
  const logs = useApi<LogEntry[]>(apiPath('/logs', { ...scope, level, q: query, limit: String(LIMIT) }))

  useEffect(() => setText(query), [query])
  useEffect(() => {
    if (text === query) return
    const timer = window.setTimeout(() => {
      window.location.replace(link('logs', '', { ...scope, level, q: text }))
    }, 300)
    return () => window.clearTimeout(timer)
  }, [text, query, level, scope.service, scope.window])

  return (
    <Panel
      title="Kayıtlar"
      action={
        <div className="row">
          <input type="search" placeholder="Mesajda ara" aria-label="Mesajda ara" value={text} onChange={(e) => setText(e.target.value)} />
          <Segmented label="Seviye" value={level} options={levelOptions}
            onChange={(value) => { window.location.hash = link('logs', '', { ...scope, q: text, level: value }) }} />
        </div>
      }
    >
      <Loaded state={logs} isEmpty={(d) => d.length === 0}
        empty={query || level ? <>Bu filtreyle eşleşen kayıt yok. <a href={link('logs', '', { ...scope })}>Filtreleri temizle</a></> : 'Bu aralıkta kayıt yok.'}>
        {(entries) => (
          <>
            <LogTable logs={entries} query={query} traceLink={(id) => link('traces', id, { ...scope })} />
            {entries.length === LIMIT && <p className="muted small table-note">En yeni {LIMIT} kayıt gösteriliyor. Daha eskisi için arama yap veya filtrele.</p>}
          </>
        )}
      </Loaded>
    </Panel>
  )
}

export function LogTable({ logs, query = '', traceLink }: { logs: LogEntry[]; query?: string; traceLink?: (id: string) => string }) {
  const [open, setOpen] = useState<number | null>(null)
  return (
    <div className="table-scroll">
      <table className="logs">
        <thead><tr><th>Zaman</th><th>Seviye</th><th>Servis</th><th>Mesaj</th>{traceLink && <th>İz</th>}</tr></thead>
        <tbody>
          {logs.map((l) => {
            const level = levels[l.level as keyof typeof levels] ?? levels.info
            const expandable = Object.keys(l.attributes).length > 0
            const message = <Highlight text={l.message} query={query} />
            return (
              <Fragment key={l.id}>
                <tr className={`log-${level.tone}`}>
                  <td className="nowrap muted"><time dateTime={l.timestamp}>{formatDateTime(l.timestamp)}</time></td>
                  <td><Badge tone={level.tone}>{level.label}</Badge></td>
                  <td className="nowrap">{l.service}</td>
                  <td className="log-message">
                    {expandable
                      ? <button className="plain" aria-expanded={open === l.id} onClick={() => setOpen(open === l.id ? null : l.id)}>{message}</button>
                      : message}
                  </td>
                  {traceLink && <td className="nowrap">{l.trace_id && <a href={traceLink(l.trace_id)} aria-label={`${l.message}: isteği incele`}>İncele</a>}</td>}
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
