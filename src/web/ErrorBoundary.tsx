import { Component, type ReactNode } from "react";

type Props = { fallback: ReactNode; children: ReactNode };

/** 一部の描画に失敗しても、画面全体が消えないようにする */
export class ErrorBoundary extends Component<Props, { hasError: boolean }> {
  override state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  override render() {
    return this.state.hasError ? this.props.fallback : this.props.children;
  }
}
