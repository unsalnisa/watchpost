import { Fragment, useMemo, useState } from 'react'
import { apiPath, useApi, type LogEntry, type Span, type TraceSummary } from '../api'
import { formatDateTime, formatMs, preciseTime } from '../format'
import { Icon } from '../icons'
import { link, type PageProps } from '../route'
import { Attributes, Badge, Loaded, Meter, Panel, Segmented } from '../ui'
import { LogTable } from './Logs'

export function TracesPage(props: PageProps) {
  return props.route.id ? <Detail key={props.route.id} {...props} /> : <List {...props} />
}

const outcomes = [['', 'Tümü'], ['true', 'Hatalı']] as const
const orders = [['', 'En yeni'], ['duration', 'En yavaş']] as const
const minimums = [['', 'Her süre'], ['100', '100 ms üstü'], ['500', '500 ms üstü'], ['1000', '1 sn üstü'], ['3000', '3 sn üstü']] as const

function List({ route, scope }: PageProps) {
  const errors = outcomes.find(([value]) => value === route.params.errors)?.[0] ?? ''
  const sort = orders.find(([value]) => value === route.params.sort)?.[0] ?? ''
  const min_ms = minimums.find(([value]) => value === route.params.min_ms)?.[0] ?? ''
  const traces = useApi<TraceSummary[]>(apiPath('/traces', { ...scope, errors, sort, min_ms, limit: '100' }))
  const go = (change: Record<string, string>) => {
    window.location.hash = link('traces', '', { ...scope, errors, sort, min_ms, ...change })
  }
  return (
    <Panel
      title="İstekler"
      action={
        <div className="row">
          <select aria-label="En az süre" value={min_ms} onChange={(e) => go({ min_ms: e.target.value })}>
            {minimums.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <Segmented label="Sonuç" value={errors} options={outcomes} onChange={(value) => go({ errors: value })} />
          <Segmented label="Sıralama" value={sort} options={orders} onChange={(value) => go({ sort: value })} />
        </div>
      }
    >
      <Loaded state={traces} isEmpty={(d) => d.length === 0}
        empty={errors || min_ms ? <>Bu filtreyle eşleşen istek yok. <a href={link('traces', '', { ...scope })}>Filtreleri temizle</a></> : 'Bu aralıkta istek yok.'}>
        {(list) => {
          const longest = Math.max(...list.map((t) => t.duration_ms), 0.001)
          return (
            <div className="table-scroll">
              <table className="stack">
                <thead><tr><th>İstek</th><th>Servis</th><th>Sonuç</th><th>Süre</th><th className="num">Adım</th><th>Zaman</th></tr></thead>
                <tbody>
                  {list.map((t) => (
                    <tr key={t.trace_id}>
                      <td className="primary-cell"><a href={link('traces', t.trace_id, { ...scope })}><code>{t.name}</code></a></td>
                      <td data-label="Servis">{t.service}{t.services > 1 && <span className="muted"> +{t.services - 1}</span>}</td>
                      <td data-label="Sonuç">{t.has_error ? <Badge tone="critical">Hatalı</Badge> : <span className="muted">Başarılı</span>}</td>
                      <td data-label="Süre" className="duration"><Meter ratio={t.duration_ms / longest} tone={t.has_error ? 'critical' : 'neutral'} />{formatMs(t.duration_ms)}</td>
                      <td data-label="Adım" className="num">{t.span_count}</td>
                      <td data-label="Zaman" className="nowrap">{formatDateTime(t.start_time)}</td>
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
      <a className="back" href={link('traces', '', { ...scope })}><Icon name="back" />Tüm istekler</a>
      <Loaded state={trace}>{({ spans }) => <Waterfall spans={spans} />}</Loaded>
      <Panel title="Bu isteğin logları">
        <Loaded state={logs} empty="Bu istek için log yok." isEmpty={(d) => d.length === 0}>
          {(entries) => <LogTable logs={entries.toReversed()} />}
        </Loaded>
      </Panel>
    </>
  )
}

function Waterfall({ spans }: { spans: Span[] }) {
  const rows = useMemo(() => arrange(spans), [spans])
  const [selected, setSelected] = useState(() => rows.findLast(({ span }) => span.is_error)?.span.span_id ?? '')
  const services = [...new Set(spans.map((s) => s.service))].sort()
  const color = (service: string) => {
    const slot = services.indexOf(service) + 1
    return slot <= 8 ? `var(--series-${slot})` : 'var(--text-secondary)'
  }
  const start = Math.min(...spans.map((s) => preciseTime(s.start_time)))
  const end = Math.max(...spans.map((s) => preciseTime(s.start_time) + s.duration_ms))
  const total = Math.max(end - start, 0.001)
  const root = rows[0]?.span
  const failed = spans.filter((s) => s.is_error).length

  return (
    <>
      <section className="detail-head">
        <div>
          {failed > 0 ? <Badge tone="critical">{failed} adımda hata</Badge> : <Badge tone="good">Başarılı</Badge>}
          <h2 className="headline">{root?.name ?? 'İstek'}</h2>
        </div>
        <dl className="facts">
          <div><dt>Süre</dt><dd>{formatMs(total)}</dd></div>
          <div><dt>Adım</dt><dd>{spans.length}</dd></div>
          <div><dt>Servis</dt><dd>{services.join(', ')}</dd></div>
          {root && <div><dt>Başlangıç</dt><dd>{formatDateTime(root.start_time)}</dd></div>}
        </dl>
      </section>
      <Panel
        title="Adımlar"
        action={<ul className="legend">{services.map((s) => <li key={s}><span className="swatch" style={{ background: color(s) }} />{s}</li>)}</ul>}
      >
        <div className="waterfall">
          <div className="span-row span-axis" aria-hidden="true">
            <span />
            <span className="span-ticks">{[0, 0.5, 1].map((f) => <span key={f}>{formatMs(total * f)}</span>)}</span>
            <span />
          </div>
          {rows.map(({ span, depth }) => {
            const left = ((preciseTime(span.start_time) - start) / total) * 100
            const width = Math.max((span.duration_ms / total) * 100, 0.4)
            const open = selected === span.span_id
            return (
              <Fragment key={span.span_id}>
                <button className="span-row" aria-expanded={open} onClick={() => setSelected(open ? '' : span.span_id)}>
                  <span className="span-name" style={{ paddingLeft: Math.min(depth, 8) * 14 }} title={span.name}>
                    {span.is_error && <span className="error-icon" title="Hatalı">✕</span>}{span.name}
                  </span>
                  <span className="span-track">
                    <span className="span-bar" style={{ left: `${Math.min(left, 99.6)}%`, width: `${width}%`, background: color(span.service) }} />
                  </span>
                  <span className="span-time">{formatMs(span.duration_ms)}</span>
                </button>
                {open && (
                  <div className="span-detail">
                    <p className="muted small">{span.service} · {span.kind}</p>
                    {span.status_message && <p><Badge tone="critical">{span.status_message}</Badge></p>}
                    {span.query_text && <pre>{span.query_text}</pre>}
                    <Attributes values={span.attributes} />
                  </div>
                )}
              </Fragment>
            )
          })}
        </div>
      </Panel>
    </>
  )
}
