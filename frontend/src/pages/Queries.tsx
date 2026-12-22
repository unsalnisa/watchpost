import { apiPath, useApi, type QueryStats } from '../api'
import { formatCount, formatMs } from '../format'
import { link, type PageProps } from '../route'
import { Badge, Card, Loaded } from '../ui'

export function QueriesPage({ scope }: PageProps) {
  const queries = useApi<QueryStats[]>(apiPath('/queries', { ...scope }))
  return (
    <Card title="En yavaş veritabanı sorguları">
      <Loaded state={queries} empty="Bu aralıkta sorgu yok." isEmpty={(d) => d.length === 0}>
        {(list) => (
          <div className="table-scroll">
            <table>
              <thead><tr><th>Sorgu</th><th>Servis</th><th className="num">Çalışma</th><th className="num">Hata</th><th className="num">Ortalama</th><th className="num">p95</th><th className="num">En uzun</th><th>En yavaş iz</th></tr></thead>
              <tbody>
                {list.map((q) => (
                  <tr key={`${q.service} ${q.query}`}>
                    <td><code className="query">{q.query.replace(/\s+/g, ' ').trim()}</code></td>
                    <td>{q.service}</td>
                    <td className="num">{formatCount(q.total)}</td>
                    <td className="num">{q.errors > 0 ? <Badge tone="critical">{formatCount(q.errors)}</Badge> : 0}</td>
                    <td className="num">{formatMs(q.avg_ms)}</td>
                    <td className="num">{formatMs(q.p95_ms)}</td>
                    <td className="num">{formatMs(q.max_ms)}</td>
                    <td><a href={link('traces', q.slowest_trace_id, { ...scope })}>Aç</a></td>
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
