import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { api } from '@/api';
import { FileDropZone } from '@/components/ui/file-drop-zone';
import { useNumberSetting } from '@/stores/settings.store';
import { linesFromPdf, type ImportItem } from './lines';

/** Where a PDF invoice is dropped or chosen. Its lines come with prices at the usual markup. */
export function PdfDropZone({ onLines }: { onLines: (lines: ImportItem[], fileName: string) => void }) {
  const { t } = useTranslation();
  const usualMarkup = useNumberSetting('default_markup_percent');

  async function read(file: File) {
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
    }
  }

  return (
    <FileDropZone
      extensions={['.pdf']}
      label={t('Drop PDF invoice here or click to browse')}
      busyLabel={t('Parsing invoice...')}
      wrongKind={t('Please upload a PDF file')}
      onFile={read}
    />
  );
}
