import { Component, ComponentChildren, JSX } from "preact";
import { EmptyState } from "./Card";

/**
 * Per-card error boundary. If a card throws during render (e.g. a valid-but-
 * wrong-shape data file slips past the guards), it degrades to a single error
 * card instead of tearing down the whole dashboard tree.
 */
export class Boundary extends Component<{ children: ComponentChildren }, { err: string | null }> {
  state = { err: null as string | null };

  static getDerivedStateFromError(err: unknown) {
    return { err: String(err) };
  }

  render(): JSX.Element | ComponentChildren {
    if (this.state.err) {
      return (
        <section class="cc-card">
          <header class="cc-card-head">
            <div class="cc-card-title">Card error</div>
          </header>
          <div class="cc-card-body">
            <EmptyState error={this.state.err} />
          </div>
        </section>
      );
    }
    return this.props.children;
  }
}
