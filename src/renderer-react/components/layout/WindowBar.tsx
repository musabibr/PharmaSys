import { useEffect, useRef } from 'react';
import { DirectionProvider } from '@radix-ui/react-direction';
import { useTranslation } from 'react-i18next';
import { Maximize, Minus, MoreHorizontal, Plus, RotateCw, Type } from 'lucide-react';
import { api } from '@/api';
import { receiptShop } from '@/lib/receipt';
import { useSettingsStore } from '@/stores/settings.store';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

/** Only in the program on Windows. */
export const hasWindowBar = !!window.api?.windowBar?.isOurs();
if (hasWindowBar) document.documentElement.dataset.windowBar = '';

/** The top edge of the window, instead of the one of Windows. Its place is kept free in globals.css. */
export function WindowBar() {
  const { t, i18n } = useTranslation();
  const shop = useSettingsStore((s) => receiptShop(s.settings).name);
  const bar = useRef<HTMLDivElement>(null);

  // The buttons of Windows get the colours of the bar.
  useEffect(() => {
    const paint = () => {
      const { backgroundColor, color } = getComputedStyle(bar.current!);
      void api.windowBar.setColors(backgroundColor, color);
    };
    paint();
    const observer = new MutationObserver(paint); // light or dark is a class of <html>
    observer.observe(document.documentElement, { attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  const item = (Icon: typeof Plus, text: string, keys: string, action: Parameters<typeof api.windowBar.act>[0], keepsOpen = false) => (
    <DropdownMenuItem className="cursor-pointer gap-2" onSelect={(e) => { if (keepsOpen) e.preventDefault(); void api.windowBar.act(action); }}>
      <Icon className="h-4 w-4" />{text}<DropdownMenuShortcut><bdi dir="ltr">{keys}</bdi></DropdownMenuShortcut>
    </DropdownMenuItem>
  );
  return (
    <DirectionProvider dir={i18n.dir()}><div ref={bar} className="window-bar bg-sidebar text-sidebar-foreground">
      <div className="window-bar-free">
        <span className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[4px] bg-primary text-[10px] font-black text-primary-foreground">P</span>
        <bdi className="min-w-0 truncate text-xs font-semibold">{shop}</bdi>
        {shop !== 'PharmaSys' && <span className="shrink-0 text-xs opacity-60">PharmaSys</span>}
        <span className="flex-1" />
        <DropdownMenu>
          <DropdownMenuTrigger className="window-bar-button" aria-label={t('Size and window')} title={t('Size and window')}><MoreHorizontal className="h-4 w-4" /></DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="z-[10002] w-64">
            {item(Plus, t('Larger'), 'Ctrl +', 'larger', true)}
            {item(Minus, t('Smaller'), 'Ctrl −', 'smaller', true)}
            {item(Type, t('Normal size'), 'Ctrl 0', 'normal', true)}
            <DropdownMenuSeparator />
            {item(Maximize, t('Full screen'), 'F11', 'fullscreen')}
            {item(RotateCw, t('Load the screen again'), 'Ctrl R', 'reload')}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div></DirectionProvider>
  );
}
