import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, ClipboardCopy, FileDown, MessageCircle, Printer } from 'lucide-react';
import { api } from '@/api';
import type { DayReport } from '@/api/types';
import { readKept, writeKept } from '@/hooks/useKept';
import { usePermission } from '@/hooks/usePermission';
import { practiceName, practiceText } from '@/lib/practice';
import { html, paperPage, printHtml } from '@/lib/print';
import { receiptShop } from '@/lib/receipt';
import { cn } from '@/lib/utils';
import { dayText } from '@/lib/when';
import { useSettingsStore } from '@/stores/settings.store';
import { Notice, type NoticeText } from '@/components/purchases/Notice';
import { Button } from '@/components/ui/button';
import { DateField } from '@/components/ui/date-field';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { addDaysISO, todayLocalISO } from '../../../core/common/dates';
import { dayMessage, partsOf, type DayPart } from './day-message';

interface Kept { language?: string; without?: DayPart[] }

/** WhatsApp shows *this* in bold. */
const bold = (line: string) => line.split(/\*([^*]+)\*/).map((part, i) => (i % 2 ? <b key={i}>{part}</b> : part));

/** The day as a message that can be sent, printed or saved. */
export function DayMessageDialog({ day, onClose }: { day?: string; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const settings = useSettingsStore((s) => s.settings);
  const [date, setDate] = useState(day);
  const [report, setReport] = useState<DayReport>();
  const [choice, setChoice] = useState<Kept>(() => readKept<Kept>('day-message') ?? {});
  const [notice, setNotice] = useState<NoticeText | null>(null);
  const [isSaving, setSaving] = useState(false);
  const [failed, setFailed] = useState('');
  const [tries, setTries] = useState(0);
  const asked = useRef(0);

  useEffect(() => {
    const number = ++asked.current;
    if (date) setReport((old) => (old?.date === date ? old : undefined)); // never another day under this date
    setNotice(null);
    setFailed('');
    api.reports.getDay(date).then((answer) => { if (number === asked.current) setReport(answer); },
      (err: Error) => { if (number === asked.current) setFailed(err.message); });
  }, [date, tries]);

  function change(next: Kept) {
    setChoice(next);
    setNotice(null);
    writeKept('day-message', next);
  }

  const today = todayLocalISO();
  const shown = date ?? report?.date ?? today;
  const language = choice.language ?? i18n.language;
  const without = new Set(choice.without);
  const shop = receiptShop(settings).name;
  const words = i18n.getFixedT(language) as (key: string) => string;
  const text = report ? practiceText(dayMessage(report, { t: words, language, shop, without }), words) : '';
  const dir = language === 'ar' ? 'rtl' : 'ltr';

  async function copy(): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(text);
      setNotice({ text: t('Copied. Paste it into WhatsApp.') });
      return true;
    } catch {
      setNotice({ text: t('Could not copy; select the text and copy it yourself'), isError: true });
      return false;
    }
  }
  async function openWhatsApp() {
    if (!await copy()) return;
    try {
      await api.pdf.openWhatsApp();
      setNotice({ text: t('Copied. Choose the person in WhatsApp and paste it there.') });
    } catch {
      setNotice({ text: t('Copied, but WhatsApp could not be opened here.'), isError: true });
    }
  }
  const page = () => html`<div dir="${dir}" style="text-align:start;font-size:15px;line-height:1.8">${text.split('\n').map((line) => (
    html`<div>${line ? line.split(/\*([^*]+)\*/).map((part, i) => (i % 2 ? html`<strong>${part}</strong>` : part)) : '\u00a0'}</div>`))}</div>`;
  async function savePdf() {
    setSaving(true);
    try {
      const { saved, path } = await api.pdf.save(paperPage(page(), { portrait: true }), practiceName(`${shop} ${dayText(report!.date).replace(/\//g, '-')}`));
      if (saved) setNotice({ text: t('Saved: {{file}}', { file: path ?? '' }) });
    } catch (err) {
      setNotice({ text: err instanceof Error ? err.message : String(err), isError: true });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="flex max-h-[92vh] max-w-3xl flex-col">
        <DialogHeader>
          <DialogTitle>{t('The day in one message')}</DialogTitle>
          <DialogDescription>{t('Send it to yourself or to the owner. Only what you may see is in it.')}</DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 gap-5">
          <div className="min-h-64 min-w-0 flex-1 overflow-y-auto rounded-lg bg-muted/60 p-4">
            {!report ? (failed
              ? <div role="alert" className="space-y-3 py-16 text-center text-sm"><p>{failed}</p><Button variant="outline" onClick={() => setTries(tries + 1)}>{t('Try again')}</Button></div>
              : <Skeleton className="h-64 w-full" />
            ) : (
              <pre dir={dir} data-testid="day-message" className="select-text whitespace-pre-wrap font-sans break-words rounded-lg bg-[#d9fdd3] px-4 py-3 text-sm leading-relaxed text-neutral-900 shadow-sm dark:bg-[#144d37] dark:text-neutral-50">
                {bold(text)}
              </pre>
            )}
          </div>
          <div className="flex w-56 shrink-0 flex-col gap-4 overflow-y-auto">
            <div>
              <p className="mb-1 text-sm font-medium">{t('Day')}</p>
              <div className="flex items-center gap-1">
                <Button size="icon" variant="outline" className="h-9 w-9 shrink-0" aria-label={t('The day before')} onClick={() => setDate(addDaysISO(shown, -1))}><ChevronLeft className="h-4 w-4" /></Button>
                <DateField className="min-w-0" value={shown} max={today} aria-label={t('Day')} onChange={(value) => { if (value) setDate(value); }} />
                <Button size="icon" variant="outline" className="h-9 w-9 shrink-0" aria-label={t('The day after')} disabled={shown >= today} onClick={() => setDate(addDaysISO(shown, 1))}><ChevronRight className="h-4 w-4" /></Button>
              </div>
            </div>
            <div role="group" aria-label={t('Language of the message')}>
              <p className="mb-1 text-sm font-medium">{t('Language of the message')}</p>
              <div className="flex gap-1">
                {[['ar', 'العربية'], ['en', 'English']].map(([id, name]) => (
                  <Button key={id} size="sm" className="flex-1" variant={language === id ? 'default' : 'outline'} aria-pressed={language === id} onClick={() => change({ ...choice, language: id })}>{name}</Button>
                ))}
              </div>
            </div>
            {report && (
              <fieldset>
                <legend className="mb-1 text-sm font-medium">{t('What is in it')}</legend>
                {partsOf(report, t).map(({ id, name }) => (
                  <label key={id} className="flex cursor-pointer items-center gap-2 py-1 text-sm">
                    <input type="checkbox" className="h-4 w-4 accent-primary" checked={!without.has(id)}
                      onChange={(e) => change({ ...choice, without: e.target.checked ? [...without].filter((part) => part !== id) : [...without, id] })} />
                    {name}
                  </label>
                ))}
              </fieldset>
            )}
          </div>
        </div>
        <Notice notice={notice} className="flex-none" />
        <div className={cn('flex flex-wrap gap-2', !report && 'pointer-events-none opacity-50')}>
          <Button className="gap-1.5" onClick={() => void openWhatsApp()}><MessageCircle className="h-4 w-4" />{t('Open in WhatsApp')}</Button>
          <Button variant="outline" className="gap-1.5" onClick={() => void copy()}><ClipboardCopy className="h-4 w-4" />{t('Copy')}</Button>
          <Button variant="outline" className="gap-1.5" disabled={isSaving} onClick={() => void savePdf()}><FileDown className="h-4 w-4" />{t('Save as PDF')}</Button>
          <Button variant="outline" className="gap-1.5" onClick={() => printHtml(page(), { portrait: true })}><Printer className="h-4 w-4" />{t('Print')}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Only for those who may see the first page. */
export function DayMessageButton({ isAsked = false }: { isAsked?: boolean }) {
  const { t } = useTranslation();
  const may = usePermission('reports.dashboard');
  const [isOpen, setOpen] = useState(false);
  useEffect(() => { if (isAsked) setOpen(true); }, [isAsked]);
  if (!may) return null;
  return (
    <>
      <Button variant="outline" className="gap-2" data-tour="day-message" onClick={() => setOpen(true)}><MessageCircle className="h-4 w-4" />{t('The day in one message')}</Button>
      {isOpen && <DayMessageDialog onClose={() => setOpen(false)} />}
    </>
  );
}
