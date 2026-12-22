import { useSyncExternalStore } from 'react'

interface Toast {
  id: number
  message: string
  action?: { label: string; run: () => void }
}

let toasts: Toast[] = []
let nextId = 1
const listeners = new Set<() => void>()

function update(next: Toast[]) {
  toasts = next
  listeners.forEach((listener) => listener())
}

const dismiss = (id: number) => update(toasts.filter((t) => t.id !== id))

export function showToast(message: string, action?: Toast['action']) {
  const id = nextId++
  update([...toasts.slice(-2), { id, message, action }])
  window.setTimeout(() => dismiss(id), action ? 8000 : 4000)
}

export function Toasts() {
  const list = useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    () => toasts,
  )
  return (
    <div className="toasts" role="status">
      {list.map((t) => (
        <div key={t.id} className="toast">
          <span>{t.message}</span>
          {t.action && <button onClick={() => { t.action!.run(); dismiss(t.id) }}>{t.action.label}</button>}
        </div>
      ))}
    </div>
  )
}
