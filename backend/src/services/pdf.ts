import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

export interface PageChunk {
  text: string;
  pageNumber: number;
  chunkIndex: number;
}

const CHUNK_SIZE = 600;
const CHUNK_OVERLAP = 100;
const MAX_CHUNKS = 400;

function chunkText(text: string, pageNumber: number, startIndex: number): PageChunk[] {
  const chunks: PageChunk[] = [];
  let pos = 0;
  let chunkIndex = startIndex;

  while (pos < text.length) {
    let end = Math.min(pos + CHUNK_SIZE, text.length);

    if (end < text.length) {
      const breakAt = text.lastIndexOf('. ', end);
      if (breakAt > pos + CHUNK_SIZE / 2) {
        end = breakAt + 2;
      } else {
        const nlAt = text.lastIndexOf('\n', end);
        if (nlAt > pos + CHUNK_SIZE / 2) end = nlAt + 1;
      }
    }

    const chunk = text.slice(pos, end).trim();
    if (chunk.length > 20) {
      chunks.push({ text: chunk, pageNumber, chunkIndex });
      chunkIndex++;
    }

    const next = end - CHUNK_OVERLAP;
    if (next <= pos) break; // no forward progress — stop chunking this page
    pos = next;
  }

  return chunks;
}

export async function parsePdf(filePath: string): Promise<{ chunks: PageChunk[]; pageCount: number }> {
  // Use pdftotext (poppler) — runs as a native binary with no JS heap overhead
  // -layout preserves whitespace structure; -enc UTF-8 for proper encoding
  const { stdout } = await execFileAsync('pdftotext', ['-layout', '-enc', 'UTF-8', filePath, '-']);

  // Split on form-feed characters (pdftotext inserts \f between pages)
  const pages = stdout.split('\f').filter((p) => p.trim().length > 0);
  const pageCount = pages.length;

  const chunks: PageChunk[] = [];
  let globalChunkIndex = 0;

  for (let i = 0; i < pages.length; i++) {
    if (chunks.length >= MAX_CHUNKS) break;
    const pageText = pages[i].trim();
    if (!pageText) continue;
    const pageChunks = chunkText(pageText, i + 1, globalChunkIndex);
    chunks.push(...pageChunks);
    globalChunkIndex += pageChunks.length;
  }

  return { chunks: chunks.slice(0, MAX_CHUNKS), pageCount };
}
