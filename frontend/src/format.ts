const number = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 1 })
const compact = new Intl.NumberFormat('tr-TR', { notation: 'compact', maximumFractionDigits: 1 })
const seconds = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 })

export const formatNumber = (n: number) => number.format(n)
export const formatCount = (n: number) => (n < 10_000 ? number.format(n) : compact.format(n))
export const formatPercent = (n: number) => `%${number.format(n)}`

export function formatMs(ms: number | null | undefined): string {
  if (ms == null) return '—'
  return ms >= 1000 ? `${seconds.format(ms / 1000)} sn` : `${number.format(ms)} ms`
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString('tr-TR', {
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  })
}

export function formatAxisTime(iso: string, windowed: string): string {
  const long = windowed === '168h'
  return new Date(iso).toLocaleString('tr-TR', long
    ? { day: '2-digit', month: '2-digit' }
    : { hour: '2-digit', minute: '2-digit' })
}

export function formatAgo(iso: string): string {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000))
  if (s < 60) return `${s} sn önce`
  if (s < 3600) return `${Math.floor(s / 60)} dk önce`
  if (s < 86_400) return `${Math.floor(s / 3600)} sa önce`
  return `${Math.floor(s / 86_400)} gün önce`
}

export const metricLabels: Record<string, string> = {
  error_rate: 'Hata oranı',
  p95_ms: 'p95 yanıt süresi',
  p99_ms: 'p99 yanıt süresi',
  request_count: 'İstek sayısı',
}

export function formatMetric(metric: string, value: number): string {
  if (metric === 'error_rate') return formatPercent(value)
  if (metric === 'request_count') return formatCount(value)
  return formatMs(value)
}

export function formatDuration(from: string, to: string | null): string {
  const s = Math.max(0, Math.round(((to ? Date.parse(to) : Date.now()) - Date.parse(from)) / 1000))
  if (s < 60) return `${s} sn`
  if (s < 3600) return `${Math.floor(s / 60)} dk`
  if (s < 86_400) return `${Math.floor(s / 3600)} sa ${Math.floor((s % 3600) / 60)} dk`
  return `${Math.floor(s / 86_400)} gün ${Math.floor((s % 86_400) / 3600)} sa`
}

export function preciseTime(iso: string): number {
  const fraction = /\.(\d+)/.exec(iso)
  return Date.parse(iso.replace(/\.\d+/, '')) + (fraction ? Number(`0.${fraction[1]}`) * 1000 : 0)
}
