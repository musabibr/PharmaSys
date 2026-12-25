import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '@/api';
import type { Category } from '@/api/types';
import { invalidateProducts } from '@/stores/products.store';
import { Notice, type NoticeText } from '@/components/purchases/Notice';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

interface CategoriesDialogProps {
  onChange: () => void;
  onClose: () => void;
}

/** The categories of the products: add one, or correct a name. */
export function CategoriesDialog({ onChange, onClose }: CategoriesDialogProps) {
  const { t } = useTranslation();
  const [categories, setCategories] = useState<Category[]>([]);
  const [name, setName] = useState('');
  const [notice, setNotice] = useState<NoticeText | null>(null);
  const load = useCallback(() => api.categories.getAll().then(setCategories, (err: Error) => setNotice({ text: err.message, isError: true })), []);
  useEffect(() => { void load(); }, [load]);

  async function save(work: () => Promise<Category>, done: (saved: Category) => NoticeText) {
    try {
      setNotice(done(await work()));
      invalidateProducts();
      onChange();
    } catch (err) {
      setNotice({ text: (err as Error).message, isError: true });
    }
    await load();
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const typed = name.trim();
    if (!typed) return;
    const known = categories.find((c) => c.name.toLowerCase() === typed.toLowerCase());
    if (known) { setNotice({ text: t('{{name}} is in the list already.', { name: known.name }), isError: true }); return; }
    await save(() => api.categories.create(typed), ({ name: saved }) => ({ text: t('Added: {{name}}', { name: saved }) }));
    setName('');
  }

  function rename(category: Category, typed: string): void {
    if (typed && typed !== category.name) void save(() => api.categories.update(category.id, typed), ({ name: saved }) => ({ text: t('Now called {{name}}', { name: saved }) }));
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Categories')}</DialogTitle>
          <DialogDescription>{t('To correct a name, click it and type.')}</DialogDescription>
        </DialogHeader>
        <form className="flex gap-2" onSubmit={(e) => void add(e)}>
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={t('e.g. Antibiotics')} aria-label={t('Category Name')} maxLength={100} />
          <Button type="submit" disabled={!name.trim()}>{t('Add')}</Button>
        </form>
        <ol className="min-h-0 flex-1 space-y-1 overflow-y-auto rounded-md border p-1.5">
          {categories.map((category, i) => (
            <li key={`${category.id} ${category.name}`} className="flex items-center gap-2">
              <span className="w-7 text-center text-sm text-muted-foreground tabular-nums">{i + 1}</span>
              <Input defaultValue={category.name} aria-label={category.name} maxLength={100}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                  if (e.key === 'Escape') { e.stopPropagation(); e.currentTarget.value = category.name; e.currentTarget.blur(); }
                }}
                onBlur={(e) => { e.currentTarget.value = e.currentTarget.value.trim() || category.name; rename(category, e.currentTarget.value); }} />
            </li>
          ))}
          {categories.length === 0 && <li className="p-4 text-center text-sm text-muted-foreground">{t('No categories yet')}</li>}
        </ol>
        <DialogFooter className="items-center gap-2">
          <Notice notice={notice} />
          <Button variant="outline" onClick={onClose}>{t('Close')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
