import type { ReactNode } from 'react'
import type { ApiState } from './api'

export function Card({ title, action, children }: { title?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="card">
      {(title || action) && (
        <header className="card-header">
          <h2>{title}</h2>
          {action}
        </header>
      )}
      {children}
    </section>
  )
}

type Tone = 'good' | 'warning' | 'critical' | 'neutral'

const icons: Record<Tone, string> = { good: '✓', warning: '!', critical: '✕', neutral: '•' }

export function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className={`badge badge-${tone}`}>
      <span className="badge-icon" aria-hidden="true">{icons[tone]}</span>
      {children}
    </span>
  )
}

export function Loaded<T>({ state, empty, isEmpty, children }: {
  state: ApiState<T>
  empty?: string
  isEmpty?: (data: T) => boolean
  children: (data: T) => ReactNode
}) {
  if (state.data === undefined) {
    return state.error
      ? <p className="notice" role="alert">Veri alınamadı: {state.error} <button onClick={state.reload}>Tekrar dene</button></p>
      : <p className="muted pad">Yükleniyor…</p>
  }
  return (
    <>
      {state.error && <p className="notice" role="alert">Son yenileme başarısız: {state.error}</p>}
      {isEmpty?.(state.data) ? <p className="muted pad">{empty}</p> : children(state.data)}
    </>
  )
}

export function Attributes({ values }: { values: Record<string, unknown> }) {
  const entries = Object.entries(values)
  if (entries.length === 0) return null
  return (
    <dl className="attributes">
      {entries.map(([key, value]) => (
        <div key={key}>
          <dt>{key}</dt>
          <dd>{typeof value === 'string' ? value : JSON.stringify(value)}</dd>
        </div>
      ))}
    </dl>
  )
}
