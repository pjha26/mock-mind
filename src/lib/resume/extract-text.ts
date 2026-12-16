// Import only from the Node.js resume route.
import { PDFParse } from 'pdf-parse';
import { ResumeError } from './errors';

export const MAX_PDF_BYTES = 3 * 1024 * 1024;
export const MAX_RESUME_CHARS = 20_000;
const MAX_PAGES = 10;

export async function extractPdfText(buffer: Buffer): Promise<string> {
  if (buffer.length > MAX_PDF_BYTES) throw new ResumeError('FILE_TOO_LARGE');
  if (buffer.toString('latin1', 0, 5) !== '%PDF-') throw new ResumeError('NOT_A_PDF');

  const parser = new PDFParse({
    data: new Uint8Array(buffer),
    isEvalSupported: false,
    stopAtErrors: true,
    useWorkerFetch: false,
    verbosity: 0,
  });
  try {
    const { total, info } = await parser.getInfo();
    if (total > MAX_PAGES) throw new ResumeError('TOO_MANY_PAGES');
    if (info?.EncryptFilterName) throw new ResumeError('UNREADABLE_OR_SCANNED');

    let text = '';
    for (let page = 1; page <= total; page++) {
      const { pages } = await parser.getText({ partial: [page], parseHyperlinks: false, pageJoiner: '' });
      const pageText = pages[0]?.text ?? '';
      if (text.length + pageText.length + (text ? 1 : 0) > MAX_RESUME_CHARS) {
        throw new ResumeError('TEXT_TOO_LONG');
      }
      text += text ? `\n${pageText}` : pageText;
    }

    if (!text.trim()) throw new ResumeError('UNREADABLE_OR_SCANNED');
    return text;
  } catch (error) {
    if (error instanceof ResumeError) throw error;
    throw new ResumeError('UNREADABLE_OR_SCANNED');
  } finally {
    await parser.destroy().catch(() => undefined);
  }
}
