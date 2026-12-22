const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 })
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })
const seconds = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })

export const formatNumber = (n: number) => number.format(n)
export const formatCount = (n: number) => (n < 10_000 ? number.format(n) : compact.format(n))
export const formatPercent = (n: number) => `${number.format(n)}%`

export function formatMs(ms: number | null | undefined): string {
  if (ms == null) return '—'
  return ms >= 1000 ? `${seconds.format(ms / 1000)} s` : `${number.format(ms)} ms`
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString('en-US', {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  })
}

export function formatAxisTime(iso: string, windowed: string): string {
  const long = windowed === '168h'
  return new Date(iso).toLocaleString('en-US', long
    ? { day: 'numeric', month: 'short' }
    : { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
}

export function formatAgo(iso: string): string {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000))
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86_400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86_400)}d ago`
}

export const metricLabels: Record<string, string> = {
  error_rate: 'Error rate',
  p95_ms: 'p95 response time',
  p99_ms: 'p99 response time',
  request_count: 'Request count',
}

export function formatMetric(metric: string, value: number): string {
  if (metric === 'error_rate') return formatPercent(value)
  if (metric === 'request_count') return formatCount(value)
  return formatMs(value)
}

export function formatDuration(from: string, to: string | null): string {
  const s = Math.max(0, Math.round(((to ? Date.parse(to) : Date.now()) - Date.parse(from)) / 1000))
  if (s < 60) return `${s} s`
  if (s < 3600) return `${Math.floor(s / 60)} min`
  if (s < 86_400) return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`
  return `${Math.floor(s / 86_400)} d ${Math.floor((s % 86_400) / 3600)} h`
}

export function preciseTime(iso: string): number {
  const fraction = /\.(\d+)/.exec(iso)
  return Date.parse(iso.replace(/\.\d+/, '')) + (fraction ? Number(`0.${fraction[1]}`) * 1000 : 0)
}
