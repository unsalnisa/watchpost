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
      showToast(`That did not work: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Panel title="Rules" action={<a className="button primary" href={openForm}>New rule</a>}>
        <Loaded state={rules} isEmpty={(d) => visible(d).length === 0}
          empty={<>No rules yet. <a href={openForm}>Add your first rule</a> to know when the error rate or response time crosses a limit.</>}>
          {(list) => (
            <div className="table-scroll">
              <table className="stack">
                <thead><tr><th>Rule</th><th>Condition</th><th>Scope</th><th>Status</th><th><span className="visually-hidden">Actions</span></th></tr></thead>
                <tbody>
                  {visible(list).map((r) => (
                    <tr key={r.id}>
                      <td className="primary-cell">{r.name}{r.has_webhook && <div className="muted small">Notifies a webhook</div>}</td>
                      <td data-label="Condition"><div>{condition(r)}<div className="muted small">over the last {r.window_seconds / 60} min</div></div></td>
                      <td data-label="Scope"><a href={link('overview', '', { ...scope, service: r.service, endpoint: r.endpoint })}>{r.service} {r.endpoint && <code>{r.endpoint}</code>}</a></td>
                      <td data-label="Status">{!r.enabled ? <Badge tone="neutral">Off</Badge> : r.firing ? <Badge tone="critical">Firing</Badge> : <Badge tone="good">Normal</Badge>}</td>
                      <td className="actions">
                        <button disabled={busy} aria-label={`${r.name}: ${r.enabled ? 'turn off' : 'turn on'}`}
                          onClick={() => run(() => send('PATCH', `/alerts/rules/${r.id}`, { enabled: !r.enabled }), r.enabled ? 'Rule turned off.' : 'Rule turned on.')}>
                          {r.enabled ? 'Turn off' : 'Turn on'}
                        </button>
                        <button disabled={busy} aria-label={`${r.name}: delete`} onClick={() => setDeleting(r)}>Delete</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Loaded>
      </Panel>
      <Panel title="Alert history">
        <Loaded state={incidents} empty="No alerts have fired." isEmpty={(d) => visible(d).length === 0}>
          {(list) => (
            <div className="table-scroll">
              <table className="stack">
                <thead><tr><th>Rule</th><th>Condition</th><th className="num">Measured</th><th>Status</th><th>Started</th><th className="num">Duration</th></tr></thead>
                <tbody>
                  {visible(list).map((i) => (
                    <tr key={i.id}>
                      <td className="primary-cell">{i.rule_name}<div className="muted small">{i.service} {i.endpoint}</div></td>
                      <td data-label="Condition">{condition(i)}</td>
                      <td data-label="Measured" className="num">{formatMetric(i.metric, i.value)}</td>
                      <td data-label="Status">
                        <div>
                          {i.resolved_at ? <Badge tone="good">Resolved</Badge> : <Badge tone="critical">Firing</Badge>}
                          {i.notify_error && <div className="muted small">Notification failed: {i.notify_error}</div>}
                        </div>
                      </td>
                      <td data-label="Started" className="nowrap">{formatDateTime(i.started_at)}</td>
                      <td data-label="Duration" className="num">{formatDuration(i.started_at, i.resolved_at)}</td>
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
          onCreated={() => { reload(); closeForm(); showToast('Rule added. It is checked every 15 seconds.') }} />
      )}
      {deleting && (
        <ConfirmDialog title="Delete rule" confirmLabel="Delete rule" onClose={() => setDeleting(null)}
          message={`This deletes "${deleting.name}" and its alert history. This cannot be undone.`}
          onConfirm={() => void run(() => send('DELETE', `/alerts/rules/${deleting.id}`), 'Rule deleted.')} />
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
  const unit = metric === 'error_rate' ? '%' : metric === 'request_count' ? 'requests' : 'ms'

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
    <Dialog title="New rule" onClose={onClose}>
      {problem && <p className="notice" role="alert">Could not add the rule: {problem}</p>}
      <form className="form" onSubmit={submit}>
        <label className="full">Name<input name="name" required maxLength={100} placeholder="Checkout errors" /></label>
        <label>Service
          <input name="service" required list="services" defaultValue={service} />
          <datalist id="services">{services.map((s) => <option key={s} value={s} />)}</datalist>
        </label>
        <label>Endpoint (optional)<input name="endpoint" placeholder="/checkout" defaultValue={endpoint} /></label>
        <label>Metric
          <select value={metric} onChange={(e) => setMetric(e.target.value)}>
            {Object.entries(metricLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label>Condition
          <select name="operator"><option value="gt">is above</option><option value="lt">is below</option></select>
        </label>
        <label>Threshold ({unit})<input name="threshold" type="number" min="0" step="any" required /></label>
        <label>Window (minutes)<input name="window" type="number" min="1" max="1440" step="1" defaultValue="5" required /></label>
        <label className="full">Webhook URL (optional)<input name="webhook" type="url" placeholder="https://" /></label>
        <div className="dialog-actions full">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy}>{busy ? 'Adding…' : 'Add rule'}</button>
        </div>
      </form>
    </Dialog>
  )
}
