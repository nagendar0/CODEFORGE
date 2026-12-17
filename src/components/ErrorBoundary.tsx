import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  fallback?: (error: Error, reset: () => void) => ReactNode;
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('CodeForge UI error boundary caught:', error, info);
  }

  render() {
    if (this.state.error) {
      if (this.props.fallback) {
        return this.props.fallback(this.state.error, () => this.setState({ error: null }));
      }
      return (
        <div className="min-h-screen bg-[#0b101b] text-slate-100 flex items-center justify-center p-6">
          <div className="max-w-lg w-full rounded-lg border border-slate-800 bg-[#101726] p-6 space-y-4">
            <h1 className="text-base font-semibold text-rose-400">CodeForge Encountered an Error</h1>
            <p className="text-xs font-mono text-slate-300 break-words">
              {this.state.error.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-3.5 py-1.5 rounded bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
            >
              Reload IDE
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
