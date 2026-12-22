import { useState, type FormEvent } from 'react'
import { apiPath, send, useApi, type AlertRule, type Incident } from '../api'
import { ConfirmDialog, Dialog } from '../Dialog'
import { formatDateTime, formatDuration, formatMetric, metricLabels } from '../format'
import { link, type PageProps } from '../route'
import { showToast } from '../toast'
import { Badge, Loaded, Panel } from '../ui'

const condition = (r: { metric: string; operator: string; threshold: number }) =>
  `${metricLabels[r.metric] ?? r.metric} ${r.operator === 'lt' ? '<' : '>'} ${formatMetric(r.metric, r.threshold)}`

export function AlertsPage({ route, scope }: PageProps) {
  const rules = useApi<AlertRule[]>(apiPath('/alerts/rules'))
  const incidents = useApi<Incident[]>(apiPath('/alerts/incidents'))
  const services = useApi<string[]>(apiPath('/services'), 30_000)
  const [deleting, setDeleting] = useState<AlertRule | null>(null)
  const [busy, setBusy] = useState(false)
  const visible = <T extends { service: string }>(list: T[]) => list.filter((x) => !scope.service || x.service === scope.service)
  const openForm = link('alerts', '', { ...scope, new: '1' })
  const closeForm = () => { window.location.hash = link('alerts', '', { ...scope }) }

  const reload = () => {
    rules.reload()
    incidents.reload()
  }
  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try {
      await action()
      reload()
      showToast(done)
    } catch (err) {
      showToast(`İşlem yapılamadı: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Panel title="Kurallar" action={<a className="button primary" href={openForm}>Yeni kural</a>}>
        <Loaded state={rules} isEmpty={(d) => visible(d).length === 0}
          empty={<>Henüz kural yok. Hata oranı veya yanıt süresi sınırı aşınca haber almak için <a href={openForm}>ilk kuralı ekle</a>.</>}>
          {(list) => (
            <div className="table-scroll">
              <table className="stack">
                <thead><tr><th>Kural</th><th>Koşul</th><th>Kapsam</th><th>Durum</th><th><span className="visually-hidden">İşlem</span></th></tr></thead>
                <tbody>
                  {visible(list).map((r) => (
                    <tr key={r.id}>
                      <td className="primary-cell">{r.name}{r.has_webhook && <div className="muted small">Webhook ile bildirilir</div>}</td>
                      <td data-label="Koşul"><div>{condition(r)}<div className="muted small">son {r.window_seconds / 60} dakikada</div></div></td>
                      <td data-label="Kapsam"><a href={link('overview', '', { ...scope, service: r.service, endpoint: r.endpoint })}>{r.service} {r.endpoint && <code>{r.endpoint}</code>}</a></td>
                      <td data-label="Durum">{!r.enabled ? <Badge tone="neutral">Kapalı</Badge> : r.firing ? <Badge tone="critical">Çalıyor</Badge> : <Badge tone="good">Normal</Badge>}</td>
                      <td className="actions">
                        <button disabled={busy} aria-label={`${r.name}: ${r.enabled ? 'kapat' : 'aç'}`}
                          onClick={() => run(() => send('PATCH', `/alerts/rules/${r.id}`, { enabled: !r.enabled }), r.enabled ? 'Kural kapatıldı.' : 'Kural açıldı.')}>
                          {r.enabled ? 'Kapat' : 'Aç'}
                        </button>
                        <button disabled={busy} aria-label={`${r.name}: sil`} onClick={() => setDeleting(r)}>Sil</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Loaded>
      </Panel>
      <Panel title="Alarm geçmişi">
        <Loaded state={incidents} empty="Hiç alarm çalmadı." isEmpty={(d) => visible(d).length === 0}>
          {(list) => (
            <div className="table-scroll">
              <table className="stack">
                <thead><tr><th>Kural</th><th>Koşul</th><th className="num">Ölçülen</th><th>Durum</th><th>Başlangıç</th><th className="num">Süre</th></tr></thead>
                <tbody>
                  {visible(list).map((i) => (
                    <tr key={i.id}>
                      <td className="primary-cell">{i.rule_name}<div className="muted small">{i.service} {i.endpoint}</div></td>
                      <td data-label="Koşul">{condition(i)}</td>
                      <td data-label="Ölçülen" className="num">{formatMetric(i.metric, i.value)}</td>
                      <td data-label="Durum">
                        <div>
                          {i.resolved_at ? <Badge tone="good">Düzeldi</Badge> : <Badge tone="critical">Çalıyor</Badge>}
                          {i.notify_error && <div className="muted small">Bildirim gitmedi: {i.notify_error}</div>}
                        </div>
                      </td>
                      <td data-label="Başlangıç" className="nowrap">{formatDateTime(i.started_at)}</td>
                      <td data-label="Süre" className="num">{formatDuration(i.started_at, i.resolved_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Loaded>
      </Panel>
      {route.params.new && (
        <RuleForm services={services.data ?? []} service={scope.service} endpoint={route.params.endpoint ?? ''} onClose={closeForm}
          onCreated={() => { reload(); closeForm(); showToast('Kural eklendi. 15 saniyede bir kontrol edilecek.') }} />
      )}
      {deleting && (
        <ConfirmDialog title="Kuralı sil" confirmLabel="Kuralı sil" onClose={() => setDeleting(null)}
          message={`"${deleting.name}" kuralı ve alarm geçmişi silinecek. Bu geri alınamaz.`}
          onConfirm={() => void run(() => send('DELETE', `/alerts/rules/${deleting.id}`), 'Kural silindi.')} />
      )}
    </>
  )
}

function RuleForm({ services, service, endpoint, onCreated, onClose }: {
  services: string[]; service: string; endpoint: string; onCreated: () => void; onClose: () => void
}) {
  const [metric, setMetric] = useState('error_rate')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const unit = metric === 'error_rate' ? '%' : metric === 'request_count' ? 'istek' : 'ms'

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const text = (name: string) => String(data.get(name) ?? '').trim()
    setBusy(true)
    setProblem('')
    try {
      await send('POST', '/alerts/rules', {
        name: text('name'), service: text('service'), endpoint: text('endpoint'), metric,
        operator: text('operator'), threshold: Number(text('threshold')),
        window_seconds: Number(text('window')) * 60, webhook_url: text('webhook'),
      })
      onCreated()
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }

  return (
    <Dialog title="Yeni kural" onClose={onClose}>
      {problem && <p className="notice" role="alert">Kural eklenemedi: {problem}</p>}
      <form className="form" onSubmit={submit}>
        <label className="full">Ad<input name="name" required maxLength={100} placeholder="Ödeme hataları" /></label>
        <label>Servis
          <input name="service" required list="services" defaultValue={service} />
          <datalist id="services">{services.map((s) => <option key={s} value={s} />)}</datalist>
        </label>
        <label>Endpoint (isteğe bağlı)<input name="endpoint" placeholder="/checkout" defaultValue={endpoint} /></label>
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
        <label className="full">Webhook adresi (isteğe bağlı)<input name="webhook" type="url" placeholder="https://" /></label>
        <div className="dialog-actions full">
          <button type="button" onClick={onClose}>Vazgeç</button>
          <button className="primary" disabled={busy}>{busy ? 'Ekleniyor…' : 'Kural ekle'}</button>
        </div>
      </form>
    </Dialog>
  )
}
