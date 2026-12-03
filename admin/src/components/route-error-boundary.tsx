import {
  Component,
  Fragment,
  createElement,
  lazy,
  type ComponentProps,
  type ComponentType,
  type ReactNode,
} from "react";
import { AlertTriangle, RefreshCw, RotateCcw, X } from "lucide-react";
import { Button } from "./ui/button";

const lazyResetters = new Set<(force?: boolean) => void>();

export function resetLazyRoutes(force = false): void {
  for (const reset of lazyResetters) reset(force);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyRoute<T extends ComponentType<any>>(
  loader: () => Promise<{ default: T }>,
): T {
  let failed = false;
  const createLazy = () =>
    lazy(() =>
      loader().catch((err) => {
        failed = true;
        throw err;
      }),
    );
  let LazyComp = createLazy();
  lazyResetters.add((force = false) => {
    if (failed || force) {
      failed = false;
      LazyComp = createLazy();
    }
  });
  const Wrapper = (props: ComponentProps<T>) => {
    const Current = LazyComp;
    return createElement(Current, props);
  };
  return Wrapper as unknown as T;
}

export interface RouteErrorBoundaryProps {
  resetKey: string | number;
  title?: string;
  variant?: "page" | "floating";
  onBackToCourses?: () => void;
  onReload?: () => void;
  onClose?: () => void;
  children: ReactNode;
}

interface RouteErrorBoundaryState {
  error: Error | null;
  prevResetKey: string | number;
  retryCount: number;
}

export class RouteErrorBoundary extends Component<
  RouteErrorBoundaryProps,
  RouteErrorBoundaryState
> {
  state: RouteErrorBoundaryState = {
    error: null,
    prevResetKey: this.props.resetKey,
    retryCount: 0,
  };

  static getDerivedStateFromError(error: unknown): Partial<RouteErrorBoundaryState> {
    return {
      error: error instanceof Error ? error : new Error("页面加载失败，请稍后重试。"),
    };
  }

  static getDerivedStateFromProps(
    props: RouteErrorBoundaryProps,
    state: RouteErrorBoundaryState,
  ): Partial<RouteErrorBoundaryState> | null {
    if (props.resetKey !== state.prevResetKey) {
      if (state.error !== null) {
        resetLazyRoutes();
      }
      return {
        prevResetKey: props.resetKey,
        error: null,
      };
    }
    return null;
  }

  private handleRetry = () => {
    resetLazyRoutes();
    this.setState((prev) => ({
      error: null,
      retryCount: prev.retryCount + 1,
    }));
  };

  private handleReload = () => {
    if (this.props.onReload) {
      this.props.onReload();
      return;
    }
    window.location.reload();
  };

  private handleClose = () => {
    resetLazyRoutes();
    this.setState({ error: null });
    this.props.onClose?.();
  };

  render() {
    const { error, retryCount } = this.state;
    if (error) {
      if (this.props.variant === "floating") {
        return (
          <div
            className="surface fixed right-4 bottom-4 z-50 max-w-sm p-4 shadow-lg"
            role="alert"
          >
            <div className="flex flex-col items-start gap-2.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-destructive">
                <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
                <span>{this.props.title ?? "组件加载失败"}</span>
              </div>
              <p className="text-xs text-muted-foreground">
                {error.message || "当前弹窗未能正常加载，可尝试重试或关闭后继续操作。"}
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <Button type="button" size="sm" onClick={this.handleRetry}>
                  <RotateCcw />
                  重试
                </Button>
                {this.props.onClose && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={this.handleClose}
                  >
                    <X />
                    关闭
                  </Button>
                )}
              </div>
            </div>
          </div>
        );
      }

      return (
        <div className="surface p-6" role="alert">
          <div className="flex flex-col items-start gap-3">
            <div className="flex items-center gap-2 text-base font-semibold text-destructive">
              <AlertTriangle className="size-5 shrink-0" aria-hidden="true" />
              <span>{this.props.title ?? "页面加载或渲染失败"}</span>
            </div>
            <p className="text-sm text-muted-foreground">
              {error.message || "当前页面未能正常显示，可尝试重新加载或通过左侧导航切换页面。"}
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button type="button" size="sm" onClick={this.handleRetry}>
                <RotateCcw />
                重试
              </Button>
              {this.props.onBackToCourses && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={this.props.onBackToCourses}
                >
                  返回课程选择
                </Button>
              )}
              {this.props.onClose && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={this.handleClose}
                >
                  <X />
                  关闭
                </Button>
              )}
              <Button type="button" size="sm" variant="ghost" onClick={this.handleReload}>
                <RefreshCw />
                刷新页面
              </Button>
            </div>
          </div>
        </div>
      );
    }
    return <Fragment key={retryCount}>{this.props.children}</Fragment>;
  }
}
