import { config } from 'dotenv';
import { join } from 'path';
// Load .env from workspace root (one level up from backend/)
config({ path: join(__dirname, '../../.env') });
// Also try current directory for standalone runs
config();
import express from 'express';
import cors from 'cors';
import { runMigrations } from './db/migrations';
import { warmUp } from './services/embeddings';
import authRoutes from './routes/auth';
import documentsRoutes from './routes/documents';
import chatRoutes from './routes/chat';

const app = express();
const PORT = process.env.PORT ?? 3001;

app.use(cors({ origin: process.env.FRONTEND_URL ?? 'http://localhost:3000' }));
app.use(express.json());

app.get('/health', (_req, res) => res.json({ ok: true }));
app.use('/api/auth', authRoutes);
app.use('/api/documents', documentsRoutes);
app.use('/api/chat', chatRoutes);

async function start() {
  await runMigrations();
  // Warm up embedding model so first request isn't slow
  warmUp().catch((e) => console.error('Embedding warmup failed:', e));

  app.listen(PORT, () => {
    console.log(`Backend running on http://localhost:${PORT}`);
  });
}

start().catch(console.error);
