import * as fs from 'fs';

export interface PageChunk {
  text: string;
  pageNumber: number;
  chunkIndex: number;
}

const CHUNK_SIZE = 600;
const CHUNK_OVERLAP = 100;

function chunkText(text: string, pageNumber: number, startIndex: number): PageChunk[] {
  const chunks: PageChunk[] = [];
  let pos = 0;
  let chunkIndex = startIndex;

  while (pos < text.length) {
    let end = Math.min(pos + CHUNK_SIZE, text.length);

    // Try to break at sentence boundary
    if (end < text.length) {
      const breakAt = text.lastIndexOf('. ', end);
      if (breakAt > pos + CHUNK_SIZE / 2) {
        end = breakAt + 2;
      } else {
        // Fall back to newline
        const nlAt = text.lastIndexOf('\n', end);
        if (nlAt > pos + CHUNK_SIZE / 2) {
          end = nlAt + 1;
        }
      }
    }

    const chunk = text.slice(pos, end).trim();
    if (chunk.length > 20) {
      chunks.push({ text: chunk, pageNumber, chunkIndex });
      chunkIndex++;
    }

    pos = end - CHUNK_OVERLAP;
    if (pos >= end) pos = end; // safety
  }

  return chunks;
}

export async function parsePdf(filePath: string): Promise<{ chunks: PageChunk[]; pageCount: number }> {
  // pdfjs-dist v4 is ESM-only; dynamic import works from CJS Node.js context
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pdfjs = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as any as typeof import('pdfjs-dist');

  const data = new Uint8Array(fs.readFileSync(filePath));
  const doc = await pdfjs.getDocument({ data, useWorkerFetch: false, isEvalSupported: false, useSystemFonts: true }).promise;

  const pageCount = doc.numPages;
  const chunks: PageChunk[] = [];
  let globalChunkIndex = 0;

  for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
    const page = await doc.getPage(pageNum);
    const content = await page.getTextContent();

    // Build text preserving layout: group items by y-position to reconstruct table rows
    const lineMap = new Map<number, string[]>();
    for (const item of content.items) {
      if (!('str' in item)) continue;
      // Round y to nearest 2px to group same-line items
      const y = Math.round((item as { transform: number[] }).transform[5] / 2) * 2;
      if (!lineMap.has(y)) lineMap.set(y, []);
      lineMap.get(y)!.push((item as { str: string }).str);
    }

    // Sort lines top-to-bottom (PDF y increases upward)
    const lines = Array.from(lineMap.entries())
      .sort((a, b) => b[0] - a[0])
      .map(([, parts]) => parts.join(' ').trim())
      .filter((l) => l.length > 0);

    const pageText = lines.join('\n');
    if (pageText.trim().length === 0) continue;

    const pageChunks = chunkText(pageText, pageNum, globalChunkIndex);
    chunks.push(...pageChunks);
    globalChunkIndex += pageChunks.length;
  }

  await doc.destroy();
  return { chunks, pageCount };
}
