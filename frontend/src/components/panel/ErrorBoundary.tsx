import { Component, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  failed: boolean;
}

/**
 * Wraps the lazy MapView. A WebGL / map-init failure must never take the
 * results panel down with it — the checkpoint tables still work.
 */
export default class MapErrorBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(err: unknown): void {
    console.warn('Map failed to initialise', err);
  }

  render(): ReactNode {
    if (this.state.failed) {
      return (
        this.props.fallback ?? (
          <div className="map-error-card" role="alert">
            <strong>Map needs WebGL.</strong>{' '}
            <span>Results and checkpoint table still work below.</span>
          </div>
        )
      );
    }
    return this.props.children;
  }
}
