import { useState, type ReactNode } from 'react'
import type { ApiState } from './api'

export function Panel({ title, action, children }: { title?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="panel">
      {(title || action) && (
        <header className="panel-header">
          {title && <h2>{title}</h2>}
          {action}
        </header>
      )}
      {children}
    </section>
  )
}

export type Tone = 'good' | 'warning' | 'critical' | 'neutral'

const icons: Record<Tone, string> = { good: '✓', warning: '!', critical: '✕', neutral: '•' }

export function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className={`badge badge-${tone}`}>
      <span className="badge-icon" aria-hidden="true">{icons[tone]}</span>
      {children}
    </span>
  )
}

export function Segmented<T extends string>({ label, value, options, onChange }: {
  label: string
  value: T
  options: readonly (readonly [T, string])[]
  onChange: (value: T) => void
}) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map(([key, text]) => (
        <button key={key} aria-pressed={value === key} onClick={() => onChange(key)}>{text}</button>
      ))}
    </div>
  )
}

export function Loaded<T>({ state, empty, isEmpty, children }: {
  state: ApiState<T>
  empty?: ReactNode
  isEmpty?: (data: T) => boolean
  children: (data: T) => ReactNode
}) {
  if (state.data === undefined) {
    return state.error
      ? <p className="notice" role="alert">Veri alınamadı: {state.error} <button onClick={state.reload}>Tekrar dene</button></p>
      : <div className="skeleton" role="status"><span className="visually-hidden">Yükleniyor</span><i /><i /><i /></div>
  }
  return (
    <>
      {state.error && <p className="notice" role="alert">Son yenileme başarısız, eski veriler gösteriliyor: {state.error}</p>}
      {isEmpty?.(state.data) ? <div className="empty">{empty}</div> : children(state.data)}
    </>
  )
}

export function Meter({ ratio, tone = 'neutral' }: { ratio: number; tone?: Tone }) {
  const width = Math.max(0, Math.min(1, ratio)) * 100
  return <span className={`meter meter-${tone}`} aria-hidden="true"><i style={{ width: `${width}%` }} /></span>
}

export interface Sort<K extends string> {
  key: K
  descending: boolean
  toggle: (key: K) => void
}

export function useSort<K extends string>(initial: K): Sort<K> {
  const [state, setState] = useState({ key: initial, descending: true })
  return {
    ...state,
    toggle: (key) => setState((prev) => ({ key, descending: prev.key === key ? !prev.descending : true })),
  }
}

export function sortBy<T, K extends string>(rows: T[], sort: Sort<K>, value: (row: T, key: K) => number | string): T[] {
  return rows.toSorted((a, b) => {
    const left = value(a, sort.key)
    const right = value(b, sort.key)
    const order = typeof left === 'string' ? left.localeCompare(String(right), 'tr') : left - Number(right)
    return sort.descending ? -order : order
  })
}

export function SortHeader<K extends string>({ sort, name, numeric, children }: {
  sort: Sort<K>
  name: K
  numeric?: boolean
  children: ReactNode
}) {
  const active = sort.key === name
  return (
    <th className={numeric ? 'num' : undefined} aria-sort={active ? (sort.descending ? 'descending' : 'ascending') : undefined}>
      <button className="sort" onClick={() => sort.toggle(name)}>
        {children}<span aria-hidden="true">{active ? (sort.descending ? '↓' : '↑') : ''}</span>
      </button>
    </th>
  )
}

export function Highlight({ text, query }: { text: string; query: string }) {
  if (!query) return text
  const at = text.toLocaleLowerCase('tr').indexOf(query.toLocaleLowerCase('tr'))
  if (at < 0) return text
  const end = at + query.length
  return <>{text.slice(0, at)}<mark>{text.slice(at, end)}</mark>{text.slice(end)}</>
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
