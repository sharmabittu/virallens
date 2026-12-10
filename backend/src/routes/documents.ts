import { Router, Request, Response } from 'express';
import multer from 'multer';
import * as path from 'path';
import * as fs from 'fs';
import { requireAuth } from '../middleware/auth';
import { query, queryOne } from '../db/client';
import {
  processDocument,
  deleteDocument,
  findExistingByFilename,
  sanitizeFilename,
} from '../services/documents';
import type { Document } from '../types';

const router = Router();

function getUploadDir(userId: string): string {
  const dir = path.join(__dirname, '../../uploads', userId);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

const storage = multer.diskStorage({
  destination: (req, _file, cb) => {
    cb(null, getUploadDir(req.userId!));
  },
  filename: (_req, file, cb) => {
    // Temp name; we rename after getting the doc ID
    cb(null, `${Date.now()}-${sanitizeFilename(file.originalname)}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype === 'application/pdf') {
      cb(null, true);
    } else {
      cb(new Error('Only PDF files are allowed'));
    }
  },
});

router.use(requireAuth);

// List user's documents
router.get('/', async (req: Request, res: Response): Promise<void> => {
  const docs = await query<Document>(
    'SELECT id, original_filename, page_count, status, error_message, created_at FROM documents WHERE user_id=$1 ORDER BY created_at DESC',
    [req.userId]
  );
  res.json(docs);
});

// Get single document
router.get('/:id', async (req: Request, res: Response): Promise<void> => {
  const doc = await queryOne<Document>(
    'SELECT id, original_filename, page_count, status, error_message, created_at FROM documents WHERE id=$1 AND user_id=$2',
    [req.params.id, req.userId]
  );
  if (!doc) {
    res.status(404).json({ error: 'Document not found' });
    return;
  }
  res.json(doc);
});

// Upload document
router.post('/upload', upload.single('file'), async (req: Request, res: Response): Promise<void> => {
  if (!req.file) {
    res.status(400).json({ error: 'No file uploaded' });
    return;
  }

  const originalFilename = req.file.originalname;

  // Versioning: replace existing document with same filename
  const existing = await findExistingByFilename(req.userId!, originalFilename);
  if (existing) {
    await deleteDocument(existing.id, req.userId!);
  }

  // Insert document record
  const [doc] = await query<Document>(
    `INSERT INTO documents (user_id, original_filename, file_path)
     VALUES ($1, $2, $3)
     RETURNING id, original_filename, page_count, status, error_message, created_at`,
    [req.userId, originalFilename, req.file.path]
  );

  // Process asynchronously (don't await)
  processDocument(doc.id, req.userId!, req.file.path).catch((e) =>
    console.error('Process error:', e)
  );

  res.status(202).json(doc);
});

// Delete document (hard delete)
router.delete('/:id', async (req: Request, res: Response): Promise<void> => {
  const deleted = await deleteDocument(req.params.id, req.userId!);
  if (!deleted) {
    res.status(404).json({ error: 'Document not found' });
    return;
  }
  res.status(204).send();
});

export default router;
