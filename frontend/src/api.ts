import { useCallback, useEffect, useState } from 'react'
import { isPaused, onPauseChange } from './preferences'

export interface Summary {
  total: number
  errors: number
  error_rate: number
  p95_ms: number | null
  p99_ms: number | null
}

export interface Overview {
  current: Summary
  previous: Summary
  open_errors: number
  firing_alerts: number
}

export interface Point {
  time: string
  total: number
  errors: number
  error_rate: number
  p50_ms: number | null
  p95_ms: number | null
}

export interface EndpointStats {
  service: string
  endpoint: string
  total: number
  errors: number
  error_rate: number
  avg_ms: number
  p50_ms: number
  p95_ms: number
  p99_ms: number
}

export interface ErrorGroup {
  id: number
  service: string
  type: string
  title: string
  method: string
  endpoint: string
  count: number
  first_seen: string
  last_seen: string
  last_message: string
  resolved_at: string | null
}

export interface ErrorDetail extends ErrorGroup {
  stack: string
  recent: { event_id: number; message: string; trace_id: string; timestamp: string }[]
}

export interface TraceSummary {
  trace_id: string
  service: string
  name: string
  start_time: string
  duration_ms: number
  span_count: number
  services: number
  has_error: boolean
}

export interface Span {
  span_id: string
  parent_span_id: string
  service: string
  name: string
  kind: string
  start_time: string
  duration_ms: number
  is_error: boolean
  status_message: string
  query_text: string
  attributes: Record<string, unknown>
}

export interface LogEntry {
  id: number
  service: string
  level: string
  message: string
  trace_id: string
  attributes: Record<string, unknown>
  timestamp: string
}

export interface QueryStats {
  service: string
  query: string
  total: number
  errors: number
  avg_ms: number
  p95_ms: number
  max_ms: number
  slowest_trace_id: string
}

export interface AlertRule {
  id: number
  name: string
  service: string
  endpoint: string
  metric: string
  operator: string
  threshold: number
  window_seconds: number
  min_requests: number
  enabled: boolean
  has_webhook: boolean
  firing: boolean
}

export interface Incident {
  id: number
  rule_id: number
  rule_name: string
  service: string
  endpoint: string
  metric: string
  operator: string
  threshold: number
  value: number
  started_at: string
  resolved_at: string | null
  notify_error: string
}

export function apiPath(path: string, params: Record<string, string | undefined> = {}): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value) query.set(key, value)
  }
  const suffix = query.toString()
  return `/api/v1${path}${suffix ? `?${suffix}` : ''}`
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new Error(body?.error ?? `The server returned ${response.status}`)
  }
  return response.status === 204 ? (undefined as T) : response.json()
}

export function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  return request<T>(apiPath(path), {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

export interface ApiState<T> {
  data: T | undefined
  error: string | undefined
  reload: () => void
}

export function useApi<T>(url: string, pollMs = 10_000): ApiState<T> {
  const [state, setState] = useState<{ url: string; data?: T; error?: string }>({ url })
  const [version, setVersion] = useState(0)
  const reload = useCallback(() => setVersion((v) => v + 1), [])

  useEffect(() => {
    const controller = new AbortController()
    let timer: number | undefined
    const load = async () => {
      try {
        const data = await request<T>(url, { signal: controller.signal })
        if (!controller.signal.aborted) setState({ url, data })
      } catch (err) {
        if (controller.signal.aborted) return
        const error = err instanceof Error ? err.message : String(err)
        setState((prev) => ({ url, data: prev.url === url ? prev.data : undefined, error }))
      }
      if (pollMs > 0 && !controller.signal.aborted) {
        timer = window.setTimeout(tick, pollMs)
      }
    }
    const tick = () => {
      if (document.hidden || isPaused()) timer = window.setTimeout(tick, pollMs)
      else void load()
    }
    const unsubscribe = onPauseChange(() => {
      if (pollMs > 0 && !isPaused()) reload()
    })
    void load()
    return () => {
      unsubscribe()
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [url, pollMs, version, reload])

  const fresh = state.url === url
  return { data: fresh ? state.data : undefined, error: fresh ? state.error : undefined, reload }
}
