import { config } from 'dotenv';
import { join } from 'path';
// Load .env from workspace root (one level up from backend/)
config({ path: join(__dirname, '../../.env') });
// Also try current directory for standalone runs
config();
import express from 'express';
import cors from 'cors';
import { runMigrations } from './db/migrations';
import { query } from './db/client';
import { processDocument } from './services/documents';
import authRoutes from './routes/auth';
import documentsRoutes from './routes/documents';
import chatRoutes from './routes/chat';

const app = express();
const PORT = process.env.PORT ?? 3001;

app.use(cors({
  origin: (origin, cb) => cb(null, true), // allow all origins in dev
  credentials: true,
}));
app.use(express.json());

app.get('/health', (_req, res) => res.json({ ok: true }));
app.use('/api/auth', authRoutes);
app.use('/api/documents', documentsRoutes);
app.use('/api/chat', chatRoutes);

async function recoverStuckDocuments() {
  // Recover processing docs AND ready docs with 0 chunks (lost after a schema migration)
  const stuck = await query<{ id: string; user_id: string; file_path: string }>(
    `SELECT d.id, d.user_id, d.file_path FROM documents d
     WHERE d.status = 'processing'
        OR (d.status = 'ready' AND NOT EXISTS (
          SELECT 1 FROM document_chunks dc WHERE dc.document_id = d.id
        ))`
  );
  if (stuck.length > 0) {
    console.log(`Recovering ${stuck.length} document(s)...`);
    for (const doc of stuck) {
      // Reset to processing so UI reflects activity
      await query("UPDATE documents SET status='processing', error_message=NULL WHERE id=$1", [doc.id]);
      processDocument(doc.id, doc.user_id, doc.file_path).catch((e) =>
        console.error(`Recovery failed for doc ${doc.id}:`, e)
      );
    }
  }
}

async function start() {
  await runMigrations();
  recoverStuckDocuments().catch((e) => console.error('Recovery error:', e));

  app.listen(PORT, () => {
    console.log(`Backend running on http://localhost:${PORT}`);
  });
}

start().catch(console.error);
