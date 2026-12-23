import { Component, type ErrorInfo, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';

function PageFailed({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <div role="alert" className="mx-auto flex max-w-lg flex-col items-center gap-3 py-16 text-center">
      <AlertTriangle className="h-10 w-10 text-destructive" />
      <h2 className="text-lg font-semibold">{t('This page could not be shown')}</h2>
      <p className="text-sm text-muted-foreground">
        {t('The other pages still work, and a sale in the cart is kept.')}
      </p>
      <code dir="ltr" className="max-w-full break-words rounded bg-muted px-3 py-2 text-xs">{error.message}</code>
      <Button onClick={onRetry}>
        <RotateCcw className="me-2 h-4 w-4" />
        {t('Try again')}
      </Button>
    </div>
  );
}

interface BoundaryProps { path: string; children: ReactNode }

class Boundary extends Component<BoundaryProps, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // the desktop app keeps this in data/errors.log
    console.error(`[PharmaSys] ${this.props.path} failed:`, error.stack ?? error.message, info.componentStack);
  }

  componentDidUpdate(before: BoundaryProps) {
    if (this.state.error && before.path !== this.props.path) this.retry();
  }

  retry = () => this.setState({ error: null });

  render() {
    return this.state.error
      ? <PageFailed error={this.state.error} onRetry={this.retry} />
      : this.props.children;
  }
}

/** Keeps a page that fails from taking the menu, the session and the cart with it. */
export function PageBoundary({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return <Boundary path={pathname}>{children}</Boundary>;
}
