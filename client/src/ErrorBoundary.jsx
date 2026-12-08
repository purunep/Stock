import { Component } from 'react';

/**
 * Catches an error thrown while drawing one part of the page, so that part shows a small notice
 * instead of the whole page going blank. `resetKey` (for example the symbol and range) clears the
 * error when it changes, so switching symbol brings the part back; the Retry button does the same.
 */
export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null, key: props.resetKey };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  static getDerivedStateFromProps(props, state) {
    // A new symbol or range: try again from a clean state.
    if (props.resetKey !== state.key) return { error: null, key: props.resetKey };
    return null;
  }

  componentDidCatch(error, info) {
    // Keep it in the console for debugging; the page itself stays up.
    console.error(`[${this.props.name || 'panel'}] ${error?.message}`, info?.componentStack || '');
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="eb" role="alert">
        <strong>{this.props.name || 'This part of the page'} hit an error.</strong>
        <span className="eb-msg">{String(this.state.error?.message || this.state.error).slice(0, 160)}</span>
        <button className="eb-retry" onClick={() => this.setState({ error: null })}>
          Retry
        </button>
      </div>
    );
  }
}
