import { getPool } from './client';

export async function runMigrations(): Promise<void> {
  const pool = getPool();

  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      email         TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      created_at    TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS documents (
      id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      original_filename TEXT NOT NULL,
      file_path         TEXT NOT NULL,
      page_count        INT,
      status            TEXT NOT NULL DEFAULT 'processing',
      error_message     TEXT,
      created_at        TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS document_chunks (
      id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      document_id   UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      content       TEXT NOT NULL,
      page_number   INT NOT NULL,
      chunk_index   INT NOT NULL,
      content_tsv   tsvector
    )
  `);

  // Add content_tsv column if upgrading from the old vector schema
  await pool.query(`
    ALTER TABLE document_chunks ADD COLUMN IF NOT EXISTS content_tsv tsvector
  `);

  // Drop old vector embedding column if present
  await pool.query(`
    ALTER TABLE document_chunks DROP COLUMN IF EXISTS embedding
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_chunks_user_id ON document_chunks (user_id)
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_chunks_tsv ON document_chunks USING GIN (content_tsv)
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS chat_messages (
      id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role       TEXT NOT NULL,
      content    TEXT NOT NULL,
      sources    JSONB,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  console.log('Migrations complete');
}
