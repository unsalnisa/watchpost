import { useMemo, useState } from 'react'
import { apiPath, useApi, type LogEntry, type Span, type TraceSummary } from '../api'
import { formatDateTime, formatMs } from '../format'
import { link, type PageProps } from '../route'
import { Attributes, Badge, Card, Loaded } from '../ui'
import { LogTable } from './Logs'

export function TracesPage(props: PageProps) {
  return props.route.id ? <Detail key={props.route.id} {...props} /> : <List {...props} />
}

function List({ route, scope }: PageProps) {
  const { errors, sort } = route.params
  const traces = useApi<TraceSummary[]>(apiPath('/traces', { ...scope, errors, sort }))
  const go = (change: Record<string, string>) => {
    window.location.hash = link('traces', '', { ...scope, errors, sort, ...change })
  }
  return (
    <Card
      title="İstek izleri"
      action={
        <div className="row">
          <label className="check"><input type="checkbox" checked={errors === 'true'} onChange={(e) => go({ errors: e.target.checked ? 'true' : '' })} />Yalnızca hatalı</label>
          <label className="check"><input type="checkbox" checked={sort === 'duration'} onChange={(e) => go({ sort: e.target.checked ? 'duration' : '' })} />En yavaş önce</label>
        </div>
      }
    >
      <Loaded state={traces} empty="Bu aralıkta iz yok." isEmpty={(d) => d.length === 0}>
        {(list) => (
          <div className="table-scroll">
            <table>
              <thead><tr><th>İstek</th><th>Servis</th><th>Durum</th><th className="num">Süre</th><th className="num">Adım</th><th className="num">Servis sayısı</th><th>Zaman</th></tr></thead>
              <tbody>
                {list.map((t) => (
                  <tr key={t.trace_id}>
                    <td><a href={link('traces', t.trace_id, { ...scope })}><code>{t.name}</code></a></td>
                    <td>{t.service}</td>
                    <td>{t.has_error ? <Badge tone="critical">Hatalı</Badge> : <Badge tone="good">Başarılı</Badge>}</td>
                    <td className="num">{formatMs(t.duration_ms)}</td>
                    <td className="num">{t.span_count}</td>
                    <td className="num">{t.services}</td>
                    <td className="nowrap">{formatDateTime(t.start_time)}</td>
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

function arrange(spans: Span[]): { span: Span; depth: number }[] {
  const ids = new Set(spans.map((s) => s.span_id))
  const children = new Map<string, Span[]>()
  for (const span of spans) {
    const parent = ids.has(span.parent_span_id) && span.parent_span_id !== span.span_id ? span.parent_span_id : ''
    children.set(parent, [...(children.get(parent) ?? []), span])
  }
  const out: { span: Span; depth: number }[] = []
  const seen = new Set<string>()
  const visit = (id: string, depth: number) => {
    for (const span of children.get(id) ?? []) {
      if (seen.has(span.span_id)) continue
      seen.add(span.span_id)
      out.push({ span, depth })
      visit(span.span_id, depth + 1)
    }
  }
  visit('', 0)
  for (const span of spans) if (!seen.has(span.span_id)) out.push({ span, depth: 0 })
  return out
}

function Detail({ route, scope }: PageProps) {
  const trace = useApi<{ spans: Span[] }>(apiPath(`/traces/${encodeURIComponent(route.id)}`), 0)
  const logs = useApi<LogEntry[]>(apiPath('/logs', { trace_id: route.id }), 0)
  return (
    <>
      <p><a href={link('traces', '', { ...scope })}>← Tüm izler</a></p>
      <Loaded state={trace}>{({ spans }) => <Waterfall spans={spans} />}</Loaded>
      <Card title="Bu isteğin logları">
        <Loaded state={logs} empty="Bu istek için log yok." isEmpty={(d) => d.length === 0}>
          {(entries) => <LogTable logs={entries.toReversed()} />}
        </Loaded>
      </Card>
    </>
  )
}

function Waterfall({ spans }: { spans: Span[] }) {
  const [selected, setSelected] = useState('')
  const rows = useMemo(() => arrange(spans), [spans])
  const services = [...new Set(spans.map((s) => s.service))].sort()
  const color = (service: string) => {
    const slot = services.indexOf(service) + 1
    return slot <= 8 ? `var(--series-${slot})` : 'var(--text-secondary)'
  }
  const start = Math.min(...spans.map((s) => Date.parse(s.start_time)))
  const end = Math.max(...spans.map((s) => Date.parse(s.start_time) + s.duration_ms))
  const total = Math.max(end - start, 0.001)
  const active = spans.find((s) => s.span_id === selected)

  return (
    <Card
      title={`${rows[0]?.span.name ?? 'İz'} · ${formatMs(total)}`}
      action={<ul className="legend">{services.map((s) => <li key={s}><span className="swatch" style={{ background: color(s) }} />{s}</li>)}</ul>}
    >
      <div className="waterfall">
        {rows.map(({ span, depth }) => {
          const left = ((Date.parse(span.start_time) - start) / total) * 100
          const width = Math.max((span.duration_ms / total) * 100, 0.4)
          return (
            <button key={span.span_id} className="span-row" aria-expanded={selected === span.span_id}
              onClick={() => setSelected(selected === span.span_id ? '' : span.span_id)}>
              <span className="span-name" style={{ paddingLeft: Math.min(depth, 8) * 14 }} title={span.name}>
                {span.is_error && <span className="error-icon" title="Hatalı">✕</span>}{span.name}
              </span>
              <span className="span-track">
                <span className="span-bar" style={{ left: `${Math.min(left, 99.6)}%`, width: `${width}%`, background: color(span.service) }} />
              </span>
              <span className="span-time">{formatMs(span.duration_ms)}</span>
            </button>
          )
        })}
      </div>
      {active ? (
        <div className="span-detail">
          <h3>{active.name}</h3>
          <p className="muted small">{active.service} · {active.kind} · {formatMs(active.duration_ms)}</p>
          {active.status_message && <p><Badge tone="critical">{active.status_message}</Badge></p>}
          {active.query_text && <pre>{active.query_text}</pre>}
          <Attributes values={active.attributes} />
        </div>
      ) : <p className="muted small">Ayrıntısını görmek için bir adıma tıkla.</p>}
    </Card>
  )
}
