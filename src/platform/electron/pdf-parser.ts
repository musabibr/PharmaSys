import { app, ipcMain } from 'electron';
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

/** Reads the lines of an invoice out of a PDF file, with a helper of its own. */
export function registerPdfParser(dataPath: string): void {
  const isDev = !app.isPackaged;
  ipcMain.handle('pdf:parsePython', async (_event, buffer: ArrayBuffer) => {
    // Write buffer to a temp file
    const tmpDir = path.join(dataPath, 'tmp');
    fs.mkdirSync(tmpDir, { recursive: true });
    const tmpFile = path.join(tmpDir, `pdf-${Date.now()}.pdf`);

    try {
      fs.writeFileSync(tmpFile, Buffer.from(buffer));

      // Resolve executable / script
      let cmd: string;
      let args: string[];

      if (isDev) {
        cmd = 'python';
        args = [path.join(__dirname, '../../../scripts/pdf_invoice_parser.py'), tmpFile];
      } else {
        const exePath = path.join(process.resourcesPath!, 'pdf_invoice_parser.exe');
        if (!fs.existsSync(exePath)) {
          throw new Error('PDF parser not found. Please reinstall the application.');
        }
        cmd = exePath;
        args = [tmpFile];
      }

      // Spawn and collect output
      const result = await new Promise<string>((resolve, reject) => {
        execFile(cmd, args, {
          timeout: 60_000,
          maxBuffer: 10 * 1024 * 1024, // 10 MB
          env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
        }, (error, stdout, stderr) => {
          // If we got valid JSON, resolve it even if there was an error (graceful degradation)
          if (stdout && stdout.trim().startsWith('[')) {
            try {
              JSON.parse(stdout); // verify it's valid JSON
              if (error) {
                console.warn('[PDFParser] Process exited with error, but partial data was recovered:', error.message);
                if (stderr) console.warn('[PDFParser] Stderr:', stderr);
              }
              return resolve(stdout);
            } catch {
              // Not valid JSON, fall through to error handling
            }
          }

          if (error) {
            if ((error as any).code === 'ENOENT') {
              reject(new Error('Python is not installed or not in PATH.'));
            } else if ((error as any).killed) {
              reject(new Error('PDF parsing timed out (60s).'));
            } else {
              reject(new Error(stderr?.trim() || error.message));
            }
            return;
          }
          resolve(stdout);
        });
      });

      // Parse JSON
      try {
        return JSON.parse(result);
      } catch {
        throw new Error('PDF parser returned invalid data.');
      }
    } finally {
      // Clean up temp file
      try { fs.unlinkSync(tmpFile); } catch { /* ignore */ }
    }
  });
}
