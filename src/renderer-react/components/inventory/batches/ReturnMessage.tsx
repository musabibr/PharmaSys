import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ClipboardCopy, Printer } from 'lucide-react';
import type { ReturnItem } from '@/api/types';
import { html, printHtml } from '@/lib/print';
import { practiceText } from '@/lib/practice';
import { receiptShop } from '@/lib/receipt';
import { useSettingsStore } from '@/stores/settings.store';
import { Notice, type NoticeText } from '@/components/purchases/Notice';
import { Button } from '@/components/ui/button';
import { Choice } from '@/components/ui/choice';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { returnMessage } from './returns';

/** The question to a supplier whether he takes these goods back, in his language, to copy or print. */
export function ReturnMessage({ supplier, items, onClose }: { supplier: string; items: ReturnItem[]; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const shop = useSettingsStore((s) => receiptShop(s.settings).name);
  const [language, setLanguage] = useState(i18n.language);
  const [typed, setTyped] = useState<string | null>(null);
  const [notice, setNotice] = useState<NoticeText | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const text = typed ?? returnMessage(supplier, items, shop, i18n.getFixedT(language) as (key: string) => string, language);
  const dir = language === 'ar' ? 'rtl' : 'ltr';

  async function copy() {
    try {
      await navigator.clipboard.writeText(practiceText(text, t));
      setNotice({ text: t('Copied. Paste it into WhatsApp.') });
    } catch {
      field.current?.select();
      setNotice({ text: t('Could not copy; select the text and copy it yourself'), isError: true });
    }
  }
  const print = () => printHtml(html`<div dir="${dir}" style="text-align:start;font-size:15px;line-height:1.8">${text.split('\n').map((line) => html`<div>${line || '\u00a0'}</div>`)}</div>`, { portrait: true });

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="flex max-h-[92vh] max-w-2xl flex-col">
        <DialogHeader>
          <DialogTitle>{t('Message to {{name}}', { name: supplier })}</DialogTitle>
          <DialogDescription>{t('You can change the text before you send it.')}</DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-1.5" role="group" aria-label={t('Language of the message')}>
          <span className="me-1 text-sm">{t('Language of the message')}</span>
          {[['ar', 'العربية'], ['en', 'English']].map(([id, name]) => (
            <Choice key={id} chosen={language === id} onClick={() => { setLanguage(id); setTyped(null); setNotice(null); }}>{name}</Choice>
          ))}
        </div>
        <Textarea ref={field} dir={dir} rows={14} className="min-h-40 flex-1 resize-none text-sm leading-relaxed" aria-label={t('Message')} value={text}
          onChange={(e) => { setTyped(e.target.value); setNotice(null); }} />
        <div className="flex items-center gap-2">
          <Button autoFocus className="h-11 gap-1.5 px-5" onClick={() => void copy()}><ClipboardCopy className="h-4 w-4" />{t('Copy for WhatsApp')}</Button>
          <Button variant="outline" className="h-11 gap-1.5" onClick={print}><Printer className="h-4 w-4" />{t('Print')}</Button>
          <Notice notice={notice} />
        </div>
      </DialogContent>
    </Dialog>
  );
}
