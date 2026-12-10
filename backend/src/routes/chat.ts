import { Router, Request, Response } from 'express';
import { requireAuth } from '../middleware/auth';
import { streamRagResponse } from '../services/rag';
import { query } from '../db/client';
import type { ChatMessage } from '../types';

const router = Router();
router.use(requireAuth);

// Stream a RAG response
router.post('/', async (req: Request, res: Response): Promise<void> => {
  const { query: userQuery } = req.body as { query?: string };

  if (!userQuery?.trim()) {
    res.status(400).json({ error: 'Query is required' });
    return;
  }

  await streamRagResponse(req.userId!, userQuery.trim(), res);
});

// Get chat history
router.get('/history', async (req: Request, res: Response): Promise<void> => {
  const messages = await query<ChatMessage>(
    'SELECT id, role, content, sources, created_at FROM chat_messages WHERE user_id=$1 ORDER BY created_at ASC',
    [req.userId]
  );
  res.json(messages);
});

export default router;
