import * as fs from 'fs';
import * as path from 'path';
import { query, queryOne } from '../db/client';
import { parsePdf } from './pdf';
import { embed } from './embeddings';
import type { Document } from '../types';

export async function processDocument(docId: string, userId: string, filePath: string): Promise<void> {
  try {
    const { chunks, pageCount } = await parsePdf(filePath);

    if (chunks.length === 0) {
      await query(
        "UPDATE documents SET status='error', error_message=$1 WHERE id=$2",
        ['No text content found in PDF', docId]
      );
      return;
    }

    // Embed all chunks
    const texts = chunks.map((c) => c.text);
    const embeddings = await embed(texts);

    // Insert chunks in batches
    const batchSize = 50;
    for (let i = 0; i < chunks.length; i += batchSize) {
      const batch = chunks.slice(i, i + batchSize);
      const batchEmbeds = embeddings.slice(i, i + batchSize);

      for (let j = 0; j < batch.length; j++) {
        const chunk = batch[j];
        const embedding = batchEmbeds[j];
        const pgVector = `[${embedding.join(',')}]`;

        await query(
          `INSERT INTO document_chunks (document_id, user_id, content, page_number, chunk_index, embedding)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [docId, userId, chunk.text, chunk.pageNumber, chunk.chunkIndex, pgVector]
        );
      }
    }

    await query(
      "UPDATE documents SET status='ready', page_count=$1 WHERE id=$2",
      [pageCount, docId]
    );

    console.log(`Processed document ${docId}: ${chunks.length} chunks, ${pageCount} pages`);
  } catch (err) {
    console.error(`Failed to process document ${docId}:`, err);
    const message = err instanceof Error ? err.message : 'Unknown error';
    await query(
      "UPDATE documents SET status='error', error_message=$1 WHERE id=$2",
      [message, docId]
    );
  }
}

export async function deleteDocument(docId: string, userId: string): Promise<boolean> {
  const doc = await queryOne<Document>(
    'SELECT * FROM documents WHERE id=$1 AND user_id=$2',
    [docId, userId]
  );

  if (!doc) return false;

  // Hard-delete file from disk
  if (fs.existsSync(doc.file_path)) {
    fs.unlinkSync(doc.file_path);
  }

  // DB delete cascades to document_chunks
  await query('DELETE FROM documents WHERE id=$1 AND user_id=$2', [docId, userId]);
  return true;
}

export async function findExistingByFilename(userId: string, filename: string): Promise<Document | null> {
  return queryOne<Document>(
    'SELECT * FROM documents WHERE user_id=$1 AND original_filename=$2',
    [userId, filename]
  );
}

export function sanitizeFilename(name: string): string {
  return path.basename(name).replace(/[^a-zA-Z0-9._-]/g, '_');
}
