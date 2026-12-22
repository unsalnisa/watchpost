const paths = {
  overview: 'M3 12h4l2.5-7 5 14 2.5-7h4',
  errors: 'M12 3 2.5 20h19L12 3Zm0 7v4.5m0 2.5v.5',
  traces: 'M3 6h11M7 12h12M12 18h9',
  queries: 'M4 6c0-1.7 3.6-3 8-3s8 1.300 8 3-3.600 3-8 3-8-1.300-8-3Zm0 0v12c0 1.700 3.600 3 8 3s8-1.300 8-3V6M4 12c0 1.700 3.600 3 8 3s8-1.300 8-3',
  logs: 'M4 5h16M4 10h10M4 15h16M4 20h7',
  alerts: 'M6 10a6 6 0 0 1 12 0c0 6 2.500 7 2.500 7h-17S6 16 6 10Zm4 10.500h4',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm5-2 5 5',
  pause: 'M8 5v14M16 5v14',
  play: 'M7 4.500v15l12-7.500-12-7.500Z',
  close: 'M5 5l14 14M19 5 5 19',
  copy: 'M9 9h11v11H9zM15 9V4H4v11h5',
  back: 'M20 12H4m7-7-7 7 7 7',
} as const

export type IconName = keyof typeof paths

export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  )
}

export function Eye({ alarmed }: { alarmed: boolean }) {
  return (
    <svg className={alarmed ? 'eye eye-alarmed' : 'eye'} viewBox="0 0 32 32" aria-hidden="true">
      <path d="M2 16C6 8 11 5 16 5s10 3 14 11c-4 8-9 11-14 11S6 24 2 16Z" />
      <circle cx="16" cy="16" r="5.5" />
    </svg>
  )
}
