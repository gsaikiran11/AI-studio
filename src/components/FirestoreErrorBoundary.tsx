import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class FirestoreErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'Unexpected application error.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('Application ErrorBoundary caught:', error, info);
  }

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    let parsedDetails: { operationType?: string; path?: string; error?: string } | null = null;
    try {
      const candidate = JSON.parse(this.state.message);
      if (candidate && typeof candidate === 'object' && 'operationType' in candidate) {
        parsedDetails = candidate;
      }
    } catch {
      // Plain error message
    }

    return (
      <div className="min-h-screen w-full flex items-center justify-center bg-[var(--ui-canvas)] p-4">
        <div className="w-full max-w-md rounded-2xl bg-[var(--ui-bg)] border border-[var(--ui-border)] p-5 shadow-[var(--ui-shadow)] space-y-3">
          <div className="flex items-center gap-2.5 text-[var(--ui-danger)]">
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <h2 className="text-sm font-bold text-[var(--ui-text)]">
              Sync or Workspace Error
            </h2>
          </div>

          <p className="text-xs text-[var(--ui-text-muted)] leading-relaxed">
            {parsedDetails
              ? `Cloud sync operation (${parsedDetails.operationType} on ${parsedDetails.path || 'unknown'}) reported: ${parsedDetails.error}`
              : this.state.message}
          </p>

          <button
            type="button"
            onClick={() => this.setState({ hasError: false, message: '' })}
            className="w-full flex items-center justify-center gap-2 rounded-lg bg-[var(--ui-accent)] hover:bg-[var(--ui-accent-dark)] text-white py-2.5 px-4 text-xs font-semibold cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            Reload Workspace
          </button>
        </div>
      </div>
    );
  }
}
