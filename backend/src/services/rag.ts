import Groq from 'groq-sdk';
import { Response } from 'express';
import { query } from '../db/client';
import type { Source } from '../types';

const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

interface ChunkRow {
  id: string;
  document_id: string;
  document_name: string;
  content: string;
  page_number: number;
}

export async function retrieveChunks(userId: string, queryText: string, limit = 8): Promise<ChunkRow[]> {
  // Full-text search using PostgreSQL tsvector/tsquery
  const rows = await query<ChunkRow>(
    `SELECT dc.id, dc.document_id, d.original_filename AS document_name,
            dc.content, dc.page_number
     FROM document_chunks dc
     JOIN documents d ON d.id = dc.document_id
     WHERE dc.user_id = $1 AND d.status = 'ready'
       AND dc.content_tsv @@ plainto_tsquery('english', $2)
     ORDER BY ts_rank_cd(dc.content_tsv, plainto_tsquery('english', $2)) DESC
     LIMIT $3`,
    [userId, queryText, limit]
  );

  // Fallback: if no full-text matches, return top chunks by recency
  if (rows.length === 0) {
    return query<ChunkRow>(
      `SELECT dc.id, dc.document_id, d.original_filename AS document_name,
              dc.content, dc.page_number
       FROM document_chunks dc
       JOIN documents d ON d.id = dc.document_id
       WHERE dc.user_id = $1 AND d.status = 'ready'
       ORDER BY dc.chunk_index ASC
       LIMIT $2`,
      [userId, limit]
    );
  }

  return rows;
}

function buildSources(chunks: ChunkRow[]): Source[] {
  // Deduplicate by (document_id, page_number), keep first occurrence (highest similarity)
  const seen = new Set<string>();
  const sources: Source[] = [];

  for (const chunk of chunks) {
    const key = `${chunk.document_id}:${chunk.page_number}`;
    if (!seen.has(key)) {
      seen.add(key);
      sources.push({
        document_id: chunk.document_id,
        document_name: chunk.document_name,
        page_number: chunk.page_number,
        excerpt: chunk.content.slice(0, 200).trim(),
      });
    }
  }

  return sources;
}

function buildSystemPrompt(chunks: ChunkRow[]): string {
  const context = chunks
    .map(
      (c, i) =>
        `[Source ${i + 1}] Document: "${c.document_name}", Page ${c.page_number}\n${c.content}`
    )
    .join('\n\n---\n\n');

  return `You are a helpful assistant that answers questions based strictly on the provided documents.

RULES:
- Answer only from the provided sources. If the answer is not in the sources, say so clearly.
- Always cite your sources inline using the format: (Source N, p. PAGE) where N matches the source number.
- Be precise and factual. A wrong answer is worse than no answer.
- If tables are present in the sources, interpret them carefully.

SOURCES:
${context}`;
}

export async function streamRagResponse(
  userId: string,
  userQuery: string,
  res: Response
): Promise<void> {
  // Set SSE headers (CORS already handled by Express cors() middleware)
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const sendEvent = (data: object) => {
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  try {
    const chunks = await retrieveChunks(userId, userQuery);

    if (chunks.length === 0) {
      sendEvent({ type: 'sources', sources: [] });
      sendEvent({
        type: 'delta',
        text: "I couldn't find any relevant information in your documents to answer this question.",
      });
      sendEvent({ type: 'done' });
      res.end();
      return;
    }

    const sources = buildSources(chunks);
    sendEvent({ type: 'sources', sources });

    const systemPrompt = buildSystemPrompt(chunks);
    let fullAnswer = '';

    const stream = await groq.chat.completions.create({
      model: 'qwen/qwen3.8-27b',
      max_tokens: 512,
      stream: true,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userQuery },
      ],
    });

    for await (const chunk of stream) {
      const text = chunk.choices[0]?.delta?.content ?? '';
      if (text) {
        fullAnswer += text;
        sendEvent({ type: 'delta', text });
      }
    }

    sendEvent({ type: 'done' });

    // Persist to chat history (fire and forget)
    persistChat(userId, userQuery, fullAnswer, sources).catch((e) =>
      console.error('Failed to persist chat:', e)
    );
  } catch (err) {
    console.error('RAG stream error:', err);
    sendEvent({ type: 'error', message: 'Failed to generate response' });
  } finally {
    res.end();
  }
}

async function persistChat(
  userId: string,
  userQuery: string,
  answer: string,
  sources: Source[]
): Promise<void> {
  await query(
    'INSERT INTO chat_messages (user_id, role, content) VALUES ($1, $2, $3)',
    [userId, 'user', userQuery]
  );
  await query(
    'INSERT INTO chat_messages (user_id, role, content, sources) VALUES ($1, $2, $3, $4)',
    [userId, 'assistant', answer, JSON.stringify(sources)]
  );
}
