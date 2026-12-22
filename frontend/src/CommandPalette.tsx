import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { apiPath, useApi, type EndpointStats, type ErrorGroup } from './api'
import { Dialog } from './Dialog'
import { link, type Scope } from './route'

interface Command {
  group: string
  label: string
  detail?: string
  href: string
}

const fold = (text: string) => text.toLowerCase()

export function CommandPalette({ scope, services, pages, onClose }: {
  scope: Scope
  services: string[]
  pages: { key: string; label: string }[]
  onClose: () => void
}) {
  const stats = useApi<{ endpoints: EndpointStats[] }>(apiPath('/stats', { window: scope.window }), 0)
  const errors = useApi<ErrorGroup[]>(apiPath('/errors', { status: 'open' }), 0)
  const [text, setText] = useState('')
  const [selected, setSelected] = useState(0)
  const list = useRef<HTMLUListElement>(null)
  const id = useId()
  const query = text.trim()

  const all: Command[] = [
    ...pages.map((p) => ({ group: 'Page', label: p.label, href: link(p.key, '', { ...scope }) })),
    ...services.map((s) => ({ group: 'Service', label: s, href: link('overview', '', { ...scope, service: s }) })),
    ...(stats.data?.endpoints ?? []).map((e) => ({
      group: 'Endpoint', label: e.endpoint, detail: e.service,
      href: link('overview', '', { ...scope, service: e.service, endpoint: e.endpoint }),
    })),
    ...(errors.data ?? []).map((e) => ({
      group: 'Error', label: e.title, detail: e.service, href: link('errors', String(e.id), { ...scope }),
    })),
  ]
  const matches = all.filter((c) => fold(`${c.group} ${c.label} ${c.detail ?? ''}`).includes(fold(query))).slice(0, 30)
  if (/^[0-9a-f]{32}$/i.test(query)) {
    matches.unshift({ group: 'Trace', label: query, href: link('traces', query.toLowerCase(), { ...scope }) })
  } else if (query) {
    matches.push({ group: 'Log', label: `Search logs for: ${query}`, href: link('logs', '', { ...scope, q: query }) })
  }
  const index = Math.min(selected, matches.length - 1)

  useEffect(() => {
    list.current?.children[index]?.scrollIntoView({ block: 'nearest' })
  }, [index])

  const open = (command: Command | undefined) => {
    if (!command) return
    window.location.hash = command.href
    onClose()
  }
  const onKey = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter') open(matches[index])
    else if (event.key === 'ArrowDown') setSelected((index + 1) % matches.length)
    else if (event.key === 'ArrowUp') setSelected((index - 1 + matches.length) % matches.length)
    else return
    event.preventDefault()
  }

  return (
    <Dialog title="Search or jump to" className="palette" hideHeader onClose={onClose}>
      <input
        role="combobox" aria-expanded="true" aria-controls={id} aria-activedescendant={matches.length ? `${id}-${index}` : undefined}
        aria-label="Search or jump to" placeholder="Page, service, endpoint, error, or trace ID" value={text} onKeyDown={onKey}
        onChange={(e) => { setText(e.target.value); setSelected(0) }}
      />
      <ul id={id} ref={list} role="listbox" aria-label="Results">
        {matches.map((c, i) => (
          <li key={c.href + c.group} id={`${id}-${i}`} role="option" aria-selected={i === index}
            onPointerMove={() => setSelected(i)} onClick={() => open(c)}>
            <span className="palette-group">{c.group}</span>
            <span className="palette-label">{c.label}</span>
            {c.detail && <span className="muted small">{c.detail}</span>}
          </li>
        ))}
      </ul>
    </Dialog>
  )
}
