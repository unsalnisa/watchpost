import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { formatDateTime } from './format'

export interface Series {
  label: string
  color: string
  values: (number | null)[]
}

export interface Band {
  from: number
  to: number
}

interface Props {
  title: string
  value?: string
  note?: ReactNode
  bands?: Band[]
  active: number | null
  onActive: (index: number | null) => void
  times: string[]
  series: Series[]
  format: (value: number) => string
  formatTime: (iso: string) => string
  minMax: number
}

const HEIGHT = 190
const MARGIN = { top: 12, right: 12, bottom: 26, left: 52 }

function niceMax(value: number): number {
  const power = 10 ** Math.floor(Math.log10(value))
  for (const step of [1, 2, 4, 5, 10]) {
    if (value <= step * power) return step * power
  }
  return value
}

export function LineChart({ title, value, note, bands = [], times, series, format, formatTime, minMax, active, onActive }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [pointed, setPointed] = useState(false)
  const titleId = useId()

  useEffect(() => {
    const element = box.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => setWidth(entry?.contentRect.width ?? 0))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const last = times.length - 1
  const plotWidth = Math.max(0, width - MARGIN.left - MARGIN.right)
  const plotHeight = HEIGHT - MARGIN.top - MARGIN.bottom
  const highest = Math.max(minMax, ...series.flatMap((s) => s.values.map((v) => v ?? 0)))
  const max = niceMax(highest)
  const x = (i: number) => MARGIN.left + (last > 0 ? (i / last) * plotWidth : plotWidth / 2)
  const y = (v: number) => MARGIN.top + plotHeight - (v / max) * plotHeight
  const index = active === null ? null : Math.min(active, last)
  const hasData = series.some((s) => s.values.some((v) => v !== null))

  const segments = (values: (number | null)[]) => {
    const out: [number, number][][] = []
    let current: [number, number][] = []
    values.forEach((v, i) => {
      if (v === null) {
        if (current.length) out.push(current)
        current = []
      } else current.push([x(i), y(v)])
    })
    if (current.length) out.push(current)
    return out
  }

  const firstTime = Date.parse(times[0] ?? '')
  const timeSpan = Date.parse(times[last] ?? '') - firstTime
  const timeX = (t: number) => MARGIN.left + Math.max(0, Math.min(1, (t - firstTime) / timeSpan)) * plotWidth
  const visibleBands = timeSpan > 0 ? bands.filter((b) => b.to > firstTime && b.from < firstTime + timeSpan) : []

  const select = (next: number) => {
    setPointed(true)
    onActive(Math.max(0, Math.min(last, next)))
  }
  const clear = () => {
    setPointed(false)
    onActive(null)
  }
  const onMove = (event: PointerEvent<SVGSVGElement>) => {
    const left = event.currentTarget.getBoundingClientRect().left
    const ratio = (event.clientX - left - MARGIN.left) / (plotWidth || 1)
    select(Math.round(ratio * last))
  }
  const onKey = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
    if (step === undefined) return
    event.preventDefault()
    select((active ?? last) + step)
  }

  const tickCount = Math.max(2, Math.min(6, Math.floor(plotWidth / 80)))
  const ticks = [...new Set(Array.from({ length: tickCount }, (_, i) => Math.round((i / (tickCount - 1)) * last)))]

  return (
    <section className="chart">
      <header className="chart-header">
        <h2 id={titleId}>{title}</h2>
        {series.length > 1 && (
          <ul className="legend">
            {series.map((s) => (
              <li key={s.label}><span className="line-key" style={{ background: s.color }} />{s.label}</li>
            ))}
          </ul>
        )}
        {value !== undefined && <p className="chart-value">{value}</p>}
        {note && <p className="small muted">{note}</p>}
      </header>
      <div className="chart-box" ref={box}>
        {width > 0 && last >= 0 && (
          <svg
            width={width} height={HEIGHT} role="img" aria-labelledby={titleId} tabIndex={0}
            onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={clear}
            onKeyDown={onKey} onBlur={clear}
          >
            {visibleBands.map((b) => (
              <rect key={b.from} className="band" x={timeX(b.from)} y={MARGIN.top}
                width={Math.max(2, timeX(b.to) - timeX(b.from))} height={plotHeight} />
            ))}
            {[0, 0.5, 1].map((f) => (
              <g key={f}>
                <line className={f === 0 ? 'baseline' : 'grid'} x1={MARGIN.left} x2={width - MARGIN.right} y1={y(max * f)} y2={y(max * f)} />
                <text className="tick" x={MARGIN.left - 8} y={y(max * f) + 4} textAnchor="end">{format(max * f)}</text>
              </g>
            ))}
            {ticks.map((i) => (
              <text key={i} className="tick" x={x(i)} y={HEIGHT - 6} textAnchor={i === 0 ? 'start' : i === last ? 'end' : 'middle'}>
                {formatTime(times[i]!)}
              </text>
            ))}
            {series.map((s) => segments(s.values).map((points, i) => (
              <g key={`${s.label}-${i}`}>
                {series.length === 1 && points.length > 1 && (
                  <path fill={s.color} opacity={0.1}
                    d={`M${points.map((p) => p.join(',')).join('L')}L${points.at(-1)![0]},${y(0)}L${points[0]![0]},${y(0)}Z`} />
                )}
                {points.length === 1
                  ? <circle cx={points[0]![0]} cy={points[0]![1]} r={4} fill={s.color} />
                  : <path className="line" stroke={s.color} d={`M${points.map((p) => p.join(',')).join('L')}`} />}
              </g>
            )))}
            {index !== null && (
              <g pointerEvents="none">
                <line className="crosshair" x1={x(index)} x2={x(index)} y1={MARGIN.top} y2={MARGIN.top + plotHeight} />
                {series.map((s) => {
                  const v = s.values[index]
                  return v == null ? null : <circle key={s.label} className="marker" cx={x(index)} cy={y(v)} r={5} fill={s.color} />
                })}
              </g>
            )}
          </svg>
        )}
        {!hasData && <p className="chart-empty muted">Bu aralıkta veri yok</p>}
        {pointed && index !== null && times[index] && (
          <div className="tooltip" role="status" style={x(index) > width / 2 ? { right: width - x(index) + 12 } : { left: x(index) + 12 }}>
            <strong>{formatDateTime(times[index])}</strong>
            {series.map((s) => (
              <span key={s.label}>
                <span className="line-key" style={{ background: s.color }} />
                {s.label}: <b>{s.values[index] == null ? 'veri yok' : format(s.values[index]!)}</b>
              </span>
            ))}
          </div>
        )}
      </div>
      {visibleBands.length > 0 && <p className="band-note small muted"><span className="band-key" />Alarmın çaldığı aralık</p>}
      <details>
        <summary>Tablo olarak göster</summary>
        <div className="table-scroll chart-table">
          <table>
            <thead><tr><th>Zaman</th>{series.map((s) => <th key={s.label} className="num">{s.label}</th>)}</tr></thead>
            <tbody>
              {times.map((t, i) => (
                <tr key={t}>
                  <td>{formatDateTime(t)}</td>
                  {series.map((s) => <td key={s.label} className="num">{s.values[i] == null ? '—' : format(s.values[i]!)}</td>)}
                </tr>
              )).reverse()}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  )
}
