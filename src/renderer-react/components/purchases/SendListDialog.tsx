import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ClipboardCopy, FileDown, Printer } from 'lucide-react';
import { api } from '@/api';
import type { NeededItem } from '@/api/types';
import { practiceName, practiceText } from '@/lib/practice';
import { paperPage, printHtml } from '@/lib/print';
import { receiptShop } from '@/lib/receipt';
import { dayText } from '@/lib/when';
import { useSettingsStore } from '@/stores/settings.store';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { todayLocalISO } from '../../../core/common/dates';
import { Notice, type NoticeText } from './Notice';
import { listMessage, listPage } from './order-list';

/** The list for everybody who is asked: as a message, a PDF, or on paper. */
export function SendListDialog({ items, onClose }: { items: NeededItem[]; onClose: () => void }) {
  const { t } = useTranslation();
  const settings = useSettingsStore((s) => s.settings);
  const [notice, setNotice] = useState<NoticeText | null>(null);
  const [isSaving, setSaving] = useState(false);
  const text = useRef<HTMLTextAreaElement>(null);
  const message = practiceText(listMessage(items, t), t);
  const page = () => listPage(items, receiptShop(settings), todayLocalISO(), t);

  async function copy() {
    try {
      await navigator.clipboard.writeText(message);
      setNotice({ text: t('Copied. Paste it into WhatsApp.') });
    } catch {
      text.current?.select();
      setNotice({ text: t('Could not copy; select the text and copy it yourself'), isError: true });
    }
  }
  async function savePdf() {
    setSaving(true);
    try {
      const { saved, path } = await api.pdf.save(paperPage(page(), { portrait: true }), practiceName(`${t('What we need')} ${dayText(todayLocalISO()).replace(/\//g, '-')}`));
      if (saved) setNotice({ text: t('Saved: {{file}}', { file: path ?? '' }) });
    } catch (err) {
      setNotice({ text: err instanceof Error ? err.message : String(err), isError: true });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('Send or print the list')}</DialogTitle>
          <DialogDescription>{t('Everybody you ask gets the same list, without prices. They can answer with the numbers.')}</DialogDescription>
        </DialogHeader>
        <Textarea ref={text} readOnly dir="auto" rows={12} className="resize-none text-sm" aria-label={t('Message')} value={message} />
        <div className="flex flex-wrap gap-2">
          <Button autoFocus className="gap-1.5" onClick={() => void copy()}><ClipboardCopy className="h-4 w-4" />{t('Copy for WhatsApp')}</Button>
          <Button variant="outline" className="gap-1.5" disabled={isSaving} onClick={() => void savePdf()}><FileDown className="h-4 w-4" />{t('Save as PDF')}</Button>
          <Button variant="outline" className="gap-1.5" onClick={() => printHtml(page(), { portrait: true })}><Printer className="h-4 w-4" />{t('Print')}</Button>
        </div>
        <Notice notice={notice} className="flex-none" />
      </DialogContent>
    </Dialog>
  );
}
