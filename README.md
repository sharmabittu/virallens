# ViralLens — Chat With Your Documents

**GitHub:** https://github.com/sharmabittu/virallens

Upload your PDFs and ask questions in plain language. Answers cite the exact document and page they came from.

## Quick Start

**Prerequisites:** Node.js 20+, PostgreSQL 14+, [Groq API key](https://console.groq.com) (free), [poppler](https://poppler.freedesktop.org/) (`pdftotext`)

```bash
# macOS — install dependencies
brew install postgresql poppler

# Create the database and user
psql postgres -c "CREATE USER virallens WITH PASSWORD 'virallens';"
psql postgres -c "CREATE DATABASE virallens OWNER virallens;"

# Clone and configure
git clone https://github.com/sharmabittu/virallens.git && cd virallens
cp .env.example .env          # fill in GROQ_API_KEY and DATABASE_URL

# Install and run
npm install
npm run dev:frontend           # Next.js on port 3000

# In a separate terminal, start the backend (needs 4GB heap for Node.js)
cd backend
node --max-old-space-size=4096 dist/index.js
# Or run dev mode:
npm run dev
```

Frontend: http://localhost:3000  
Backend API: http://localhost:3001

> **Note on `--max-old-space-size=4096`:** The backend processes PDFs using `pdftotext` and indexes them with PostgreSQL. The 4GB flag prevents Node's default heap limit from killing the process during heavy workloads.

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
                              │  PostgreSQL              │
                              │  (full-text search with  │
                              │   tsvector / GIN index)  │
                              └─────────────────────────┘
```

### Upload Pipeline

1. PDF uploaded via multipart form → saved to `backend/uploads/{userId}/`
2. `pdftotext` (poppler) extracts text page-by-page as a native subprocess — no JS heap overhead
3. Text chunked at ~600 chars with 100-char overlap, respecting sentence boundaries (max 400 chunks)
4. Each chunk indexed as `tsvector` using PostgreSQL's built-in GIN full-text index
5. Document status set to `ready`; stuck documents auto-recovered on backend restart

### Chat / RAG Pipeline

1. User query runs `plainto_tsquery('english', query)` against all the user's chunks
2. `ts_rank_cd` ranks results; top 8 chunks retrieved with their doc name + page number
3. Groq (`qwen/qwen3.8-27b`) streams a markdown-formatted answer, instructed to cite sources inline
4. Sources sent as first SSE event; answer tokens stream after; chat history persisted to DB

---

## Key Design Decisions

### PostgreSQL full-text search over pgvector

The original design used `@xenova/transformers` (ONNX) for local embeddings and pgvector for cosine similarity search. During development, the ONNX WASM runtime consumed 4GB+ of heap even for small batches — consistently crashing Node.js. Rather than add infrastructure (a Python embedding service, a GPU, more RAM), we switched to PostgreSQL's built-in `tsvector` / `ts_rank_cd` full-text search. This requires zero external dependencies, runs in <5ms per query, and correctly handles policy manual queries where users search with domain-specific keywords.

### `pdftotext` over pdfjs / pdf-parse

`pdfjs-dist` and `pdf-parse` both load a full JavaScript PDF rendering engine that consumed 2GB+ for a 330KB PDF. `pdftotext` is a native C binary (part of poppler) that runs as a child process — it uses zero Node.js heap and returns plain text in milliseconds. It also handles layout better for structured documents (tables, columns).

### Groq over Anthropic

User didn't have Anthropic credits. Groq offers a free tier with fast inference. The streaming API is OpenAI-compatible so the switch was a one-file change.

### Strict per-user data isolation

Every `document_chunks` row has a `user_id` column. Every retrieval query is `WHERE user_id = $1`. Enforced at the service layer, not just the route layer.

### Document versioning by filename

Uploading `report.pdf` when you already have one hard-deletes the old document (file + all chunks) first, then processes the new one. Cascade delete via PostgreSQL foreign keys handles cleanup automatically.

### SSE streaming over WebSockets

Server-Sent Events over a plain POST. The frontend reads `response.body.getReader()`. Simpler than WebSockets (no handshake, works through proxies), sufficient for unidirectional streaming.

---

## What Was Not Built (and Why)

| Feature | Reason |
|---|---|
| Semantic (vector) search | ONNX runtime OOM'd the process; full-text search is reliable and sufficient for keyword-rich policy docs |
| Docker Compose | Docker not available on the dev machine; Homebrew Postgres used instead |
| Image / chart extraction | Requires OCR; out of scope for v1 |
| S3 / cloud file storage | Local disk is simpler for evaluators; swap `fs.writeFile` for `s3.putObject` to productionize |
| Rate limiting | Ops concern; add `express-rate-limit` before shipping |
| Re-ranking / hybrid search | Would improve quality; scope for v2 |
| Multi-user document sharing | The brief says documents are private |

---

## Project Structure

```
ViralLens/
├── backend/
│   ├── src/
│   │   ├── index.ts              # Express app entry, migrations, crash recovery
│   │   ├── routes/
│   │   │   ├── auth.ts           # POST /api/auth/register|login
│   │   │   ├── documents.ts      # GET|POST|DELETE /api/documents
│   │   │   └── chat.ts           # POST /api/chat (SSE), GET /api/chat/history
│   │   ├── middleware/auth.ts    # JWT validation middleware
│   │   ├── services/
│   │   │   ├── pdf.ts            # pdftotext subprocess + chunking
│   │   │   ├── documents.ts      # process, delete, versioning
│   │   │   └── rag.ts            # FTS retrieve + Groq stream + SSE
│   │   └── db/
│   │       ├── client.ts         # pg Pool singleton
│   │       └── migrations.ts     # run-on-startup schema (idempotent)
│   ├── dist/                     # Compiled JS (gitignored)
│   └── uploads/                  # PDF files, namespaced by userId (gitignored)
├── frontend/
│   ├── app/
│   │   ├── page.tsx              # Redirect to /documents or /login
│   │   ├── login/page.tsx
│   │   ├── register/page.tsx
│   │   ├── documents/page.tsx    # Upload + document list with status polling
│   │   └── chat/page.tsx         # Streaming chat with markdown rendering + sources
│   ├── components/Nav.tsx
│   └── lib/
│       ├── api.ts                # Typed fetch helpers + SSE consumer
│       └── auth.ts               # JWT localStorage helpers
├── .env.example
├── CLAUDE.md                     # AI session documentation
└── README.md
```
