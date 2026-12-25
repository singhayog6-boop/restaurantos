import React from 'react';

type State = { hasError: boolean; incidentId: string };
export class ErrorBoundary extends React.Component<React.PropsWithChildren, State> {
  state: State = { hasError: false, incidentId: '' };
  static getDerivedStateFromError() { return { hasError: true, incidentId: `ui-${Date.now().toString(36)}` }; }
  componentDidCatch(error: Error, info: React.ErrorInfo) {
    // Keep detailed diagnostics in the local console only; never render stack traces or secrets to users.
    console.error('[RestaurantOS UI error]', this.state.incidentId, error, info.componentStack);
  }
  render() {
    if (this.state.hasError) return <main role="alert" className="min-h-screen bg-neutral-50 flex items-center justify-center p-6"><section className="max-w-lg w-full rounded-2xl border border-neutral-200 bg-white p-8 shadow-sm"><p className="text-xs font-semibold uppercase tracking-widest text-rose-700">Something went wrong</p><h1 className="mt-2 text-2xl font-bold text-neutral-900">This screen could not load</h1><p className="mt-3 text-sm leading-6 text-neutral-600">Your session data is not displayed here. Reload the app and try again. If this continues, share the incident ID with support.</p><p className="mt-4 rounded bg-neutral-100 p-3 font-mono text-xs text-neutral-700">Incident: {this.state.incidentId}</p><button className="mt-5 rounded-lg bg-neutral-900 px-4 py-2 text-sm font-semibold text-white" onClick={() => window.location.reload()}>Reload app</button></section></main>;
    return this.props.children;
  }
}
