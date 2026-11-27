import { Component, type ErrorInfo, type ReactNode } from "react";

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("UI error", error, info.componentStack);
  }

  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="center-fill" style={{ flexDirection: "column" }}>
        <h2>Something went wrong in the interface.</h2>
        <div className="muted small">{this.state.error.message}</div>
        <div className="faint small">Unsaved label changes are kept in this browser and will be sent when the page reloads.</div>
        <button className="primary" onClick={() => location.reload()}>Reload</button>
      </div>
    );
  }
}
