import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/api';
import { cn } from '@/lib/utils';
import { useNumberSetting } from '@/stores/settings.store';
import { linesFromPdf, type ImportItem } from './lines';

/** Where a PDF invoice is dropped or chosen. Its lines come with prices at the usual markup. */
export function PdfDropZone({ onLines }: { onLines: (lines: ImportItem[], fileName: string) => void }) {
  const { t } = useTranslation();
  const usualMarkup = useNumberSetting('default_markup_percent');
  const input = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [parsing, setParsing] = useState(false);

  async function read(file: File | undefined) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.pdf')) {
      toast.error(t('Please upload a PDF file'));
      return;
    }
    setParsing(true);
    const toastId = toast.loading(t('Parsing invoice...'));
    try {
      const rows = await api.pdf.parsePython(await file.arrayBuffer());
      if (!rows?.length) {
        toast.error(t('No product rows found in the PDF'));
        return;
      }
      onLines(linesFromPdf(rows, usualMarkup), file.name);
      toast.success(t('Parsed {{count}} items from PDF', { count: rows.length }));
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      toast.dismiss(toastId);
      setParsing(false);
    }
  }

  function drag(e: React.DragEvent, over: boolean) {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(over);
  }

  return (
    <>
      <div
        onDragOver={e => drag(e, true)}
        onDragLeave={e => drag(e, false)}
        onDrop={e => { drag(e, false); void read(e.dataTransfer.files?.[0]); }}
        onClick={() => input.current?.click()}
        className={cn(
          'flex min-h-[200px] cursor-pointer flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed transition-colors',
          parsing ? 'pointer-events-none opacity-60'
            : dragOver ? 'border-primary bg-primary/5'
              : 'border-muted-foreground/25 hover:border-primary/50 hover:bg-muted/50',
        )}
      >
        {parsing ? (
          <>
            <Loader2 className="h-10 w-10 animate-spin text-primary" />
            <p className="text-sm font-medium">{t('Parsing invoice...')}</p>
          </>
        ) : (
          <>
            <Upload className={cn('h-10 w-10', dragOver ? 'text-primary' : 'text-muted-foreground/40')} />
            <div className="text-center">
              <p className="text-sm font-medium">{t('Drop PDF invoice here or click to browse')}</p>
              <p className="mt-1 text-xs text-muted-foreground">{t('Supported formats')}: .pdf</p>
            </div>
          </>
        )}
      </div>
      {/* Cleared after each choice, or choosing the same file again would do nothing. */}
      <input ref={input} type="file" accept=".pdf" className="hidden" onChange={e => { void read(e.target.files?.[0]); e.target.value = ''; }} />
    </>
  );
}
