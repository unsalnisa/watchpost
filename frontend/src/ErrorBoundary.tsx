import { Component, type ReactNode } from 'react'

export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  override render() {
    if (!this.state.failed) return this.props.children
    return (
      <p className="notice" role="alert">
        Bu sayfa gösterilirken bir sorun oluştu. <button onClick={() => this.setState({ failed: false })}>Tekrar dene</button>
      </p>
    )
  }
}
