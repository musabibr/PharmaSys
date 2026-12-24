import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';

interface FileDropZoneProps {
  /** Like '.pdf', in lower case. */
  extensions: string[];
  label: string;
  /** Shown instead of the label while onFile runs. */
  busyLabel: string;
  /** Said when another kind of file is dropped. */
  wrongKind: string;
  onFile: (file: File) => Promise<void>;
  className?: string;
}

/** Where a file is dropped or chosen. It takes the next one when onFile is done. */
export function FileDropZone({ extensions, label, busyLabel, wrongKind, onFile, className }: FileDropZoneProps) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [busy, setBusy] = useState(false);

  async function take(file: File | undefined) {
    if (!file || busy) return;
    if (!extensions.some(ending => file.name.toLowerCase().endsWith(ending))) {
      toast.error(wrongKind);
      return;
    }
    setBusy(true);
    try {
      await onFile(file);
    } finally {
      setBusy(false);
    }
  }

  function drag(e: React.DragEvent, over: boolean) {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(over);
  }

  const Icon = busy ? Loader2 : Upload;
  return (
    <>
      <button
        type="button"
        aria-busy={busy}
        disabled={busy}
        onDragOver={e => drag(e, true)}
        onDragLeave={e => drag(e, false)}
        onDrop={e => { drag(e, false); void take(e.dataTransfer.files?.[0]); }}
        onClick={() => input.current?.click()}
        className={cn(
          'flex min-h-[200px] w-full flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed transition-colors',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60',
          dragOver && !busy ? 'border-primary bg-primary/5' : 'border-muted-foreground/25 enabled:hover:border-primary/50 enabled:hover:bg-muted/50',
          className,
        )}
      >
        <Icon className={cn('h-10 w-10', busy ? 'animate-spin text-primary' : dragOver ? 'text-primary' : 'text-muted-foreground/40')} />
        <span className="text-sm font-medium">{busy ? busyLabel : label}</span>
        {!busy && <span className="-mt-2 text-xs text-muted-foreground">{t('Supported formats')}: {extensions.join(', ')}</span>}
      </button>
      {/* Cleared after each choice, or choosing the same file again would do nothing. */}
      <input ref={input} type="file" accept={extensions.join(',')} className="hidden" onChange={e => { void take(e.target.files?.[0]); e.target.value = ''; }} />
    </>
  );
}
