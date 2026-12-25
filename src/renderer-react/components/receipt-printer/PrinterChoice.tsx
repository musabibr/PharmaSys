import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CircleAlert, CircleCheck, Loader2, Printer } from 'lucide-react';
import { printTestPage, type InstalledPrinter } from '@/lib/print-receipt';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { ReceiptPrinter } from '../../../core/common/receipt-printer';

/** In the list, where null can't be a value. */
const ALWAYS_ASK = '?';
const PAPERS = [{ paper: 80, label: '80 mm (usual)' }, { paper: 58, label: '58 mm (narrow)' }] as const;

interface PrinterChoiceProps {
  /** Undefined while they are looked for. */
  printers: InstalledPrinter[] | undefined;
  /** Null: nobody has chosen yet. */
  value: ReceiptPrinter | null;
  onChange: (value: ReceiptPrinter) => void;
}

/** Which printer the receipts of this computer go to, on what paper, and whether by itself. */
export function PrinterChoice({ printers, value, onChange }: PrinterChoiceProps) {
  const { t } = useTranslation();
  const id = useId();
  const [test, setTest] = useState<{ isBusy?: boolean; text?: string; isError?: boolean }>({});

  const { printer, paper, itself } = value ?? { printer: null, paper: 80, itself: false } as const;
  const change = (part: Partial<ReceiptPrinter>) => { setTest({}); onChange({ printer, paper, itself, ...part }); };

  async function printTest(name: string) {
    setTest({ isBusy: true });
    try {
      await printTestPage(name, paper);
      setTest({ text: t('The test page is on its way. If a black square is missing on one side, choose the other paper.') });
    } catch (err) {
      setTest({ text: (err as Error).message, isError: true });
    }
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-printer`}>{t('Printer')}</Label>
        <Select value={value ? printer ?? ALWAYS_ASK : ''} onValueChange={(name) => change(name === ALWAYS_ASK ? { printer: null, itself: false } : { printer: name })}>
          <SelectTrigger id={`${id}-printer`} className="h-10"><SelectValue placeholder={t('Choose a printer')} /></SelectTrigger>
          <SelectContent>
            {printers?.map(({ name, label }) => <SelectItem key={name} value={name}><bdi>{label}</bdi></SelectItem>)}
            {printer && printers && !printers.some(({ name }) => name === printer) && <SelectItem value={printer}>{t('{{printer}} (not there any more)', { printer })}</SelectItem>}
            <SelectItem value={ALWAYS_ASK}>{t('Always ask, in the print window of Windows')}</SelectItem>
          </SelectContent>
        </Select>
        {printers?.length === 0 && <p className="text-sm text-muted-foreground">{t('No printer is installed on this computer yet.')}</p>}
      </div>

      {value && (
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">{t('Paper')}</legend>
          <div className="flex gap-2">
            {PAPERS.map(({ paper: width, label }) => (
              <Button key={width} type="button" variant={paper === width ? 'default' : 'outline'} aria-pressed={paper === width} className={cn('min-h-10 flex-1', paper !== width && 'hover:bg-muted hover:text-foreground')} onClick={() => change({ paper: width })}>{t(label)}</Button>
            ))}
          </div>
        </fieldset>
      )}

      {printer && (
        <>
          <label className="flex cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2.5 hover:bg-muted">
            <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-primary" checked={itself} onChange={(e) => change({ itself: e.target.checked })} />
            <span className="text-sm font-medium">
              {t('Print every receipt by itself')}
              <span className="block font-normal text-muted-foreground">{itself ? t('After every sale') : t('Now only when somebody presses Print')}</span>
            </span>
          </label>
          <div className="space-y-1.5">
            <Button type="button" variant="outline" className="min-h-9 gap-1.5 hover:bg-muted hover:text-foreground" disabled={test.isBusy} onClick={() => void printTest(printer)}>
              {test.isBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />}{t('Print a test page')}
            </Button>
            <p role="status" className={test.isError ? 'text-sm text-destructive' : 'text-sm'}>
              {test.text && <>{test.isError ? <CircleAlert className="me-1.5 inline h-4 w-4" /> : <CircleCheck className="me-1.5 inline h-4 w-4 text-success" />}{test.text}</>}
            </p>
          </div>
        </>
      )}
    </div>
  );
}
