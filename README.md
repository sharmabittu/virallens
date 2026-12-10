# ViralLens — Chat With Your Documents

Upload your PDFs and ask questions in plain language. Answers cite the exact document and page they came from.

## Quick Start

**Prerequisites:** Node.js 20+, Anthropic API key, Postgres with pgvector

### Option A — Docker (recommended)

```bash
git clone <repo-url> && cd ViralLens
cp .env.example .env          # fill in ANTHROPIC_API_KEY
docker-compose up -d          # starts postgres:16 + pgvector on port 5432
npm install && npm run dev
```

### Option B — Homebrew Postgres (macOS, no Docker)

```bash
# Install pgvector into your existing Postgres
brew install pgvector

# Create the database and user
psql postgres -c "CREATE USER virallens WITH PASSWORD 'virallens';"
psql postgres -c "CREATE DATABASE virallens OWNER virallens;"
psql virallens -c "CREATE EXTENSION IF NOT EXISTS vector;"

# Then start the app
cp .env.example .env          # fill in ANTHROPIC_API_KEY
npm install && npm run dev
```

### Option C — Managed Postgres (Supabase, Neon, Railway)

Create a free Postgres instance with pgvector enabled, copy the connection string into `.env` as `DATABASE_URL`, then `npm install && npm run dev`.

---

Frontend: http://localhost:3000  
Backend: http://localhost:3001

The embedding model (~25MB) downloads on first startup and is cached locally.

---

## How It Works

### Architecture

```
┌─────────────────────┐         ┌──────────────────────────────┐
│   Next.js Frontend  │  HTTP   │     Express Backend           │
│   (port 3000)       │◄───────►│     (port 3001)              │
│                     │         │                              │
│  /login  /register  │         │  /api/auth/register|login    │
│  /documents         │         │  /api/documents              │
│  /chat              │         │  /api/chat  (SSE stream)     │
└─────────────────────┘         └──────────┬───────────────────┘
                                           │
                              ┌────────────▼────────────┐
                              │  PostgreSQL + pgvector   │
                              │  (Docker, port 5432)    │
                              └─────────────────────────┘
```

### Upload Pipeline

1. PDF uploaded via multipart form → saved to `backend/uploads/{userId}/`
2. `pdfjs-dist` extracts text page-by-page, preserving table row structure
3. Text chunked at ~600 chars with 100-char overlap, respecting sentence boundaries
4. Each chunk embedded via `@xenova/transformers` (all-MiniLM-L6-v2, 384 dims, runs locally)
5. Vectors stored in PostgreSQL with pgvector; document status set to `ready`

### Chat / RAG Pipeline

1. User query embedded with the same local model
2. pgvector cosine similarity search against the user's chunks only
3. Top 8 chunks retrieved, formatted with doc name + page number as context
4. Claude (`claude-sonnet-4-6`) generates a streaming answer, instructed to cite sources
5. Sources sent as first SSE event; answer tokens stream after; chat history persisted

---

## Decisions and Trade-offs

### pgvector over a dedicated vector DB

pgvector keeps everything in one Postgres instance. Cascade deletes are automatic — when a document is deleted, all its chunks disappear atomically. No separate Pinecone/Qdrant service to manage or authenticate against. The trade-off is that pgvector's IVFFlat index needs at least some data before it's worth building; for small datasets (< 10k vectors) it performs a sequential scan anyway, which is fine.

### Local embeddings (@xenova/transformers)

`all-MiniLM-L6-v2` runs entirely in Node.js with no API key. It downloads once (~25MB) and is cached. The model is fast enough for indexing and sub-100ms for single query embedding. The trade-off vs. OpenAI `text-embedding-3-small` is retrieval quality — the local model is less powerful. For the take-home scope this is acceptable and removes an external dependency. Swapping to OpenAI embeddings is a one-file change in `backend/src/services/embeddings.ts`.

### Strict per-user data isolation

Every `document_chunks` row has a `user_id` column. Every retrieval query is `WHERE user_id = $1`. This is enforced at the service layer, not just the route layer, so a future route refactor can't accidentally leak data.

### Document versioning by filename

If you upload `report.pdf` and already have a `report.pdf`, the old document (file + all chunks) is hard-deleted first, then the new one is processed. This matches what users said: "I can't have answers coming from the old one." The alternative (keeping both and versioning) adds UI complexity for no clear benefit at v1.

### SSE streaming over WebSockets

Streaming chat responses with Server-Sent Events over a plain POST request. The frontend reads `response.body.getReader()` to consume the stream. SSE is simpler than WebSockets (no handshake, no connection upgrade, works through proxies) and sufficient for unidirectional streaming.

### No ORM

Raw SQL with `node-postgres`. Direct SQL makes pgvector syntax (`<=>` operator, `vector(384)` type) first-class — no fighting an ORM that doesn't know about pgvector. Prisma doesn't support pgvector well without raw query escape hatches anyway.

---

## What I Chose Not to Build

| Feature | Reason |
|---|---|
| Image / chart extraction from PDFs | Requires OCR (Tesseract or a vision model). pdfjs-dist handles text and tables well; images are out of scope for v1. |
| S3 / cloud file storage | Local disk is simpler for evaluators. A production deployment would swap `fs.writeFile` for `s3.putObject` in the upload route. |
| Re-ranking (hybrid BM25 + vector) | Would improve retrieval quality, especially for keyword-heavy queries. Scope for v2. |
| Rate limiting | An ops/infrastructure concern. Would add `express-rate-limit` before shipping publicly. |
| Email verification | Out of scope for the take-home. |
| Document summaries / auto-tags | Not in the brief. Would be a nice "you might want to know..." feature for onboarding. |
| Sharing documents between users | The brief explicitly says documents are private. No sharing is correct behavior. |

---

## Biggest Risks

1. **Retrieval quality on complex PDFs.** The local embedding model and simple cosine search can miss answers that require multi-hop reasoning or are buried in deeply nested tables. A hybrid BM25 + vector search with cross-encoder re-ranking would help. This is the most likely failure mode in a real user test.

2. **Large PDFs are slow to process.** A 200-page PDF can take 2–3 minutes to embed on a cold machine (embedding model loads, then each batch takes ~200ms). The UI shows "Processing" and polls every 2 seconds, so it won't appear broken, but it's not fast. Solution: parallelize chunking, use a faster embedding model, or pre-warm the model server.

3. **No authentication hardening.** The JWT secret in `.env` is developer-chosen. In production: enforce secret rotation, add refresh tokens, consider HttpOnly cookies instead of localStorage (XSS risk).

4. **File storage is local.** `backend/uploads/` is not replicated. A server restart doesn't lose the DB records but the files would be gone on a fresh deployment without volume mounts. Document records would be stuck in `processing` state forever. Fix: S3 with consistent upload confirmation before inserting the DB record.

5. **pgvector IVFFlat index not built.** At low data volumes, pgvector does a sequential scan (fine for demos). For production with millions of vectors, the IVFFlat index needs `VACUUM ANALYZE` and tuning of the `lists` parameter.

---

## Project Structure

```
ViralLens/
├── backend/
│   ├── src/
│   │   ├── index.ts              # Express app entry, migrations, warmup
│   │   ├── routes/
│   │   │   ├── auth.ts           # POST /api/auth/register|login
│   │   │   ├── documents.ts      # GET|POST|DELETE /api/documents
│   │   │   └── chat.ts           # POST /api/chat (SSE), GET /api/chat/history
│   │   ├── middleware/auth.ts    # JWT validation middleware
│   │   ├── services/
│   │   │   ├── embeddings.ts     # @xenova/transformers pipeline
│   │   │   ├── pdf.ts            # pdfjs-dist parse + chunking
│   │   │   ├── documents.ts      # process, delete, versioning
│   │   │   └── rag.ts            # retrieve + Claude stream + SSE
│   │   └── db/
│   │       ├── client.ts         # pg Pool singleton
│   │       └── migrations.ts     # run-on-startup schema
│   └── uploads/                  # PDF files, namespaced by userId (gitignored)
├── frontend/
│   ├── app/
│   │   ├── page.tsx              # Redirect to /documents or /login
│   │   ├── login/page.tsx
│   │   ├── register/page.tsx
│   │   ├── documents/page.tsx    # Upload + document list
│   │   └── chat/page.tsx         # Streaming chat + sources
│   ├── components/Nav.tsx
│   └── lib/
│       ├── api.ts                # Typed fetch helpers
│       └── auth.ts               # JWT localStorage helpers
├── docker-compose.yml            # PostgreSQL 16 with pgvector
├── .env.example
├── CLAUDE.md                     # AI setup documentation
└── README.md
```
