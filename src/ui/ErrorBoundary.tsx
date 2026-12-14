import { Component, type ReactNode } from 'react'

interface State {
  error: Error | null
}

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error) {
    console.error('خطأ في الواجهة:', error)
  }

  render() {
    if (this.state.error) {
      return (
        <div className="app">
          <div className="card" style={{ textAlign: 'center', marginTop: 40 }}>
            <h2 style={{ marginBottom: 10 }}>⚠️ صار خطأ غير متوقع</h2>
            <p className="muted" style={{ marginBottom: 16 }}>
              لا تقلق، بياناتك محفوظة. أعد تحميل الصفحة للمتابعة.
            </p>
            <p className="muted" style={{ fontSize: '0.75rem', marginBottom: 16, direction: 'ltr' }}>
              {this.state.error.message}
            </p>
            <button className="btn" onClick={() => location.reload()}>
              🔄 إعادة التحميل
            </button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}
