import { useState, type FormEvent } from 'react'
import { apiPath, send, useApi, type AlertRule, type Incident } from '../api'
import { formatDateTime, formatMetric, metricLabels } from '../format'
import type { PageProps } from '../route'
import { Badge, Card, Loaded } from '../ui'

const condition = (r: { metric: string; operator: string; threshold: number }) =>
  `${metricLabels[r.metric] ?? r.metric} ${r.operator === 'lt' ? '<' : '>'} ${formatMetric(r.metric, r.threshold)}`

export function AlertsPage({ scope }: PageProps) {
  const rules = useApi<AlertRule[]>(apiPath('/alerts/rules'))
  const incidents = useApi<Incident[]>(apiPath('/alerts/incidents'))
  const services = useApi<string[]>(apiPath('/services'), 30_000)
  const [problem, setProblem] = useState('')
  const visible = <T extends { service: string }>(list: T[]) => list.filter((x) => !scope.service || x.service === scope.service)

  const run = async (action: () => Promise<unknown>) => {
    setProblem('')
    try {
      await action()
      rules.reload()
      incidents.reload()
      return true
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err))
      return false
    }
  }

  return (
    <>
      {problem && <p className="notice" role="alert">İşlem yapılamadı: {problem}</p>}
      <Card title="Kurallar">
        <Loaded state={rules} empty="Henüz kural yok. Aşağıdan ilk kuralı ekleyebilirsin." isEmpty={(d) => visible(d).length === 0}>
          {(list) => (
            <div className="table-scroll">
              <table>
                <thead><tr><th>Kural</th><th>Koşul</th><th>Kapsam</th><th>Durum</th><th>İşlem</th></tr></thead>
                <tbody>
                  {visible(list).map((r) => (
                    <tr key={r.id}>
                      <td>{r.name}{r.has_webhook && <div className="muted small">Webhook ile bildirilir</div>}</td>
                      <td>{condition(r)}<div className="muted small">son {r.window_seconds / 60} dakikada</div></td>
                      <td>{r.service}{r.endpoint && <> <code>{r.endpoint}</code></>}</td>
                      <td>{!r.enabled ? <Badge tone="neutral">Kapalı</Badge> : r.firing ? <Badge tone="critical">Çalıyor</Badge> : <Badge tone="good">Normal</Badge>}</td>
                      <td className="nowrap">
                        <button onClick={() => run(() => send('PATCH', `/alerts/rules/${r.id}`, { enabled: !r.enabled }))}>{r.enabled ? 'Kapat' : 'Aç'}</button>{' '}
                        <button onClick={() => {
                          if (window.confirm(`"${r.name}" kuralı ve alarm geçmişi silinsin mi? Bu geri alınamaz.`)) {
                            void run(() => send('DELETE', `/alerts/rules/${r.id}`))
                          }
                        }}>Sil</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Loaded>
      </Card>
      <RuleForm key={scope.service} services={services.data ?? []} initialService={scope.service} onCreate={(body) => run(() => send('POST', '/alerts/rules', body))} />
      <Card title="Alarm geçmişi">
        <Loaded state={incidents} empty="Hiç alarm çalmadı." isEmpty={(d) => visible(d).length === 0}>
          {(list) => (
            <div className="table-scroll">
              <table>
                <thead><tr><th>Kural</th><th>Koşul</th><th className="num">Ölçülen</th><th>Durum</th><th>Başlangıç</th><th>Bitiş</th></tr></thead>
                <tbody>
                  {visible(list).map((i) => (
                    <tr key={i.id}>
                      <td>{i.rule_name}<div className="muted small">{i.service} {i.endpoint}</div></td>
                      <td>{condition(i)}</td>
                      <td className="num">{formatMetric(i.metric, i.value)}</td>
                      <td>
                        {i.resolved_at ? <Badge tone="good">Düzeldi</Badge> : <Badge tone="critical">Çalıyor</Badge>}
                        {i.notify_error && <div className="muted small">Bildirim gitmedi: {i.notify_error}</div>}
                      </td>
                      <td className="nowrap">{formatDateTime(i.started_at)}</td>
                      <td className="nowrap">{i.resolved_at ? formatDateTime(i.resolved_at) : '—'}</td>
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

function RuleForm({ services, initialService, onCreate }: {
  services: string[]; initialService: string; onCreate: (body: unknown) => Promise<boolean>
}) {
  const [metric, setMetric] = useState('error_rate')
  const [busy, setBusy] = useState(false)
  const unit = metric === 'error_rate' ? '%' : metric === 'request_count' ? 'istek' : 'ms'

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const text = (name: string) => String(data.get(name) ?? '').trim()
    setBusy(true)
    const ok = await onCreate({
      name: text('name'), service: text('service'), endpoint: text('endpoint'), metric,
      operator: text('operator'), threshold: Number(text('threshold')),
      window_seconds: Number(text('window')) * 60, webhook_url: text('webhook'),
    })
    setBusy(false)
    if (ok) form.reset()
  }

  return (
    <Card title="Yeni kural">
      <form className="form" onSubmit={submit}>
        <label>Ad<input name="name" required maxLength={100} placeholder="Ödeme hataları" /></label>
        <label>Servis
          <input name="service" required list="services" defaultValue={initialService} />
          <datalist id="services">{services.map((s) => <option key={s} value={s} />)}</datalist>
        </label>
        <label>Endpoint (isteğe bağlı)<input name="endpoint" placeholder="/checkout" /></label>
        <label>Ölçüm
          <select value={metric} onChange={(e) => setMetric(e.target.value)}>
            {Object.entries(metricLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label>Koşul
          <select name="operator"><option value="gt">büyükse</option><option value="lt">küçükse</option></select>
        </label>
        <label>Sınır ({unit})<input name="threshold" type="number" min="0" step="any" required /></label>
        <label>Süre (dakika)<input name="window" type="number" min="1" max="1440" step="1" defaultValue="5" required /></label>
        <label>Webhook adresi (isteğe bağlı)<input name="webhook" type="url" placeholder="https://" /></label>
        <button className="primary" disabled={busy}>Kural ekle</button>
      </form>
    </Card>
  )
}
