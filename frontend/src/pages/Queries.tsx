import { apiPath, useApi, type QueryStats } from '../api'
import { formatCount, formatMs, formatPercent } from '../format'
import { link, type PageProps } from '../route'
import { Loaded, Meter, Panel, sortBy, SortHeader, useSort } from '../ui'

type QueryKey = 'share' | 'total' | 'errors' | 'avg_ms' | 'p95_ms' | 'max_ms'

export function QueriesPage({ scope }: PageProps) {
  const queries = useApi<QueryStats[]>(apiPath('/queries', { ...scope }))
  const sort = useSort<QueryKey>('share')
  return (
    <Panel title="Queries using the most database time">
      <Loaded state={queries} empty="No queries in this range." isEmpty={(d) => d.length === 0}>
        {(list) => {
          const spent = (q: QueryStats) => q.avg_ms * q.total
          const all = list.reduce((sum, q) => sum + spent(q), 0) || 1
          const rows = sortBy(list, sort, (q, key) => (key === 'share' ? spent(q) : q[key]))
          return (
            <div className="table-scroll">
              <table className="stack">
                <thead>
                  <tr>
                    <th>Query</th>
                    <SortHeader sort={sort} name="share" numeric>Share of time</SortHeader>
                    <SortHeader sort={sort} name="total" numeric>Calls</SortHeader>
                    <SortHeader sort={sort} name="errors" numeric>Errors</SortHeader>
                    <SortHeader sort={sort} name="avg_ms" numeric>Average</SortHeader>
                    <SortHeader sort={sort} name="p95_ms" numeric>p95</SortHeader>
                    <SortHeader sort={sort} name="max_ms" numeric>Slowest</SortHeader>
                    <th>Example</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((q) => (
                    <tr key={`${q.service} ${q.query}`}>
                      <td className="primary-cell"><code className="query">{q.query.replace(/\s+/g, ' ').trim()}</code><div className="muted small">{q.service}</div></td>
                      <td data-label="Share of time" className="num metered">{formatPercent((spent(q) / all) * 100)}<Meter ratio={spent(q) / all} /></td>
                      <td data-label="Calls" className="num">{formatCount(q.total)}</td>
                      <td data-label="Errors" className={q.errors > 0 ? 'num worse' : 'num'}>{formatCount(q.errors)}</td>
                      <td data-label="Average" className="num">{formatMs(q.avg_ms)}</td>
                      <td data-label="p95" className="num">{formatMs(q.p95_ms)}</td>
                      <td data-label="Slowest" className="num">{formatMs(q.max_ms)}</td>
                      <td data-label="Example" className="nowrap"><a href={link('traces', q.slowest_trace_id, { ...scope })}>Slowest request</a></td>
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
