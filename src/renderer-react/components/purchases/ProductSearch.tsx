import { useId, useMemo, useState, type ReactNode, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Search } from 'lucide-react';
import type { Product } from '@/api/types';
import { cn } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { sameProduct, type Finder } from '../inventory/look-alikes';
import { findProducts, isBarcode } from './order-list';

const MOST = 6;

interface ProductSearchProps {
  id?: string;
  label: string;
  placeholder: string;
  products: Product[];
  finder: Finder;
  /** Products that are on the list of what is needed. */
  listed: ReadonlySet<number | null>;
  /** What to say about a product next to its name. */
  about: (product: Product) => ReactNode;
  onPick: (product: Product) => void;
  /** The shop doesn't have it. A scanned code comes without a name. */
  onNew: (typed: { name: string; barcode: string }) => void;
  inputRef?: Ref<HTMLInputElement>;
  autoFocus?: boolean;
  className?: string;
}

/** Type or scan, Enter takes the marked one. What the shop doesn't have can be taken as well. */
export function ProductSearch({ id, label, placeholder, products, finder, listed, about, onPick, onNew, inputRef, autoFocus, className }: ProductSearchProps) {
  const { t } = useTranslation();
  const listId = useId();
  const [text, setText] = useState('');
  const [marked, setMarked] = useState(0);
  const [hidden, setHidden] = useState(false);

  const typed = text.trim();
  const { found, similar, canAdd } = useMemo(() => {
    const hits = findProducts(products, typed, listed, MOST);
    const like = hits.length === 0 && typed.length > 2 ? sameProduct(finder, { name: typed })?.product : undefined;
    const isKnown = !!finder.exact({ name: typed, barcode: typed });
    return { found: like ? [like] : hits, similar: !!like, canAdd: typed.length > 1 && !isKnown };
  }, [products, finder, listed, typed]);
  const count = found.length + (canAdd ? 1 : 0);
  const at = Math.min(marked, count - 1);
  const isOpen = count > 0 && !hidden;

  function take(index: number) {
    if (index < 0 || index >= count) return;
    setText('');
    setMarked(0);
    const product = found[index];
    if (product) onPick(product);
    else onNew(isBarcode(typed) ? { name: '', barcode: typed } : { name: typed, barcode: '' });
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setHidden(false);
      setMarked(Math.max(0, Math.min(count - 1, at + (e.key === 'ArrowDown' ? 1 : -1))));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      take(at);
    } else if (e.key === 'Escape' && text) {
      e.stopPropagation();
      setText('');
    }
  }

  const option = (index: number) => ({
    id: `${listId}-${index}`, role: 'option', 'aria-selected': index === at, onClick: () => take(index), onMouseEnter: () => setMarked(index),
    className: cn('flex min-h-10 cursor-pointer items-center justify-between gap-3 rounded-sm px-3 py-1.5 text-sm', index === at && 'bg-primary/15'),
  });
  return (
    <div className={cn('relative', className)}>
      <Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        ref={inputRef} id={id} value={text} autoFocus={autoFocus} autoComplete="off" className="h-11 ps-10 text-base" placeholder={placeholder}
        role="combobox" aria-label={label} aria-expanded={isOpen} aria-controls={listId} aria-activedescendant={isOpen ? `${listId}-${at}` : undefined}
        onChange={(e) => { setText(e.target.value); setMarked(0); setHidden(false); }}
        onKeyDown={onKeyDown} onFocus={() => setHidden(false)} onBlur={() => setHidden(true)}
      />
      {isOpen && (
        // The box keeps the focus while something is clicked here.
        <div id={listId} role="listbox" aria-label={label} onMouseDown={(e) => e.preventDefault()} className="absolute inset-x-0 z-30 mt-1 rounded-md border bg-popover p-1 text-popover-foreground shadow-lg">
          {found.map((product, i) => (
            <div key={product.id} {...option(i)}>
              <bdi className="min-w-0 truncate font-medium">{product.name}</bdi>
              <span className="flex shrink-0 gap-2 text-xs text-muted-foreground">
                {similar && <span className="text-amber-700 dark:text-amber-400">{t('similar name')}</span>}
                {about(product)}
              </span>
            </div>
          ))}
          {canAdd && (
            <div {...option(found.length)}>
              <span className="flex min-w-0 items-center gap-1.5 text-primary"><Plus className="h-4 w-4 shrink-0" />{t('New product')}: <bdi className="truncate font-medium">{typed}</bdi></span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
