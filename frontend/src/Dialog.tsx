import { useEffect, useRef, type ReactNode } from 'react'
import { Icon } from './icons'

export function Dialog({ title, className = '', hideHeader, onClose, children }: {
  title: string
  className?: string
  hideHeader?: boolean
  onClose: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = ref.current
    if (!dialog || dialog.open) return
    dialog.showModal()
    dialog.querySelector('input')?.focus()
  }, [])

  return (
    <dialog
      ref={ref} className={`dialog ${className}`} aria-label={title}
      onCancel={(e) => { e.preventDefault(); onClose() }}
      onPointerDown={(e) => { if (e.target === e.currentTarget) onClose() }}
    >
      <div className="dialog-body">
        {!hideHeader && (
          <header className="dialog-header">
            <h2>{title}</h2>
            <button className="icon-button" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
          </header>
        )}
        {children}
      </div>
    </dialog>
  )
}

export function ConfirmDialog({ title, message, confirmLabel, onConfirm, onClose }: {
  title: string
  message: string
  confirmLabel: string
  onConfirm: () => void
  onClose: () => void
}) {
  return (
    <Dialog title={title} onClose={onClose}>
      <p>{message}</p>
      <div className="dialog-actions">
        <button onClick={onClose}>Cancel</button>
        <button className="danger" onClick={() => { onConfirm(); onClose() }}>{confirmLabel}</button>
      </div>
    </Dialog>
  )
}
