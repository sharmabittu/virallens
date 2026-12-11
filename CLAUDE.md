# ViralLens — CLAUDE.md

This file documents how Claude Code was used to build this project.

## AI Setup

**Tool:** Claude Code (claude-sonnet-4-6) via the CLI

**Primary prompts used:**

1. "Review this take-home PDF and get started on development" — triggered planning phase
2. Claude Code entered plan mode, explored the empty project, and produced a full architecture plan covering DB schema, tech stack decisions, service interfaces, and implementation order
3. After plan approval, Claude Code implemented the full stack autonomously, file by file
4. Subsequent prompts debugged runtime errors visible in browser screenshots (OOM crashes, CORS issues, model API errors)

**Key planning decisions made collaboratively:**
- Embeddings: chose `@xenova/transformers` (local, no API key) over OpenAI after asking the user — later abandoned due to OOM (see below)
- Streaming: confirmed SSE streaming for chat responses after asking the user
- LLM provider: switched from Anthropic → Groq (user had no credits)

---

## Places the AI Was Wrong

### 1. `@xenova/transformers` ONNX WASM memory consumption

**What went wrong:**

The original design used `@xenova/transformers` with the `all-MiniLM-L6-v2` model for local vector embeddings. During runtime, the ONNX WASM runtime consumed 4GB+ of heap even with `--max-old-space-size=4096`, consistently crashing Node.js with `FATAL ERROR: Reached heap limit`. The AI initially assumed the issue was the Node.js heap limit being too low; it took several failed restarts to identify the ONNX WASM runtime as the root cause.

**Fix applied:**

Switched from vector search entirely. Replaced `@xenova/transformers` + pgvector with PostgreSQL native full-text search (`tsvector` / `ts_rank_cd` / GIN index). This requires no ML model, uses no significant heap, and runs in <5ms per query.

---

### 2. `pdf-parse` / `pdfjs-dist` memory consumption

**What went wrong:**

The original PDF parser used `pdfjs-dist`. It was replaced mid-session with `pdf-parse` v1.1.1 to avoid ESM/CJS deadlock issues in ts-node-dev. Both `pdfjs-dist` and `pdf-parse` internally load a full JavaScript PDF rendering engine that consumed 2GB+ of heap for a 330KB PDF.

**Fix applied:**

Replaced both with `pdftotext` from the `poppler` package (installed via `brew install poppler`). `pdftotext` runs as a native C subprocess (`child_process.execFile`) — zero JS heap overhead. Text output is split on form-feed characters (`\f`) for page boundaries.

---

### 3. Infinite loop in `chunkText`

**What went wrong:**

The chunking function had a subtle bug: when a page's text was shorter than `CHUNK_OVERLAP` (100 chars), `pos = end - CHUNK_OVERLAP` went negative. The `while (pos < text.length)` guard stayed true, `end` stayed constant, and the loop never advanced — allocating chunks endlessly until OOM. This was the actual cause of the final OOM crashes, not the PDF size or model loading.

**How I caught it:**

The pdftotext output for the 330KB PDF was only 132KB of text. After confirming the PDF itself wasn't the issue, I traced the OOM to `Builtins_StringPrototypeTrim` and `Builtins_StringSubstring` in the V8 stack trace — string operations in an infinite loop.

**Fix applied:**

```typescript
const next = end - CHUNK_OVERLAP;
if (next <= pos) break; // no forward progress — stop chunking this page
pos = next;
```

---

### 4. Groq model names

**What went wrong:**

The API was configured to use `llama-3.3-70b-versatile`, then `llama-3.1-8b-instant` — both returned 404 "model not found". The Groq account had a non-standard model list.

**Fix applied:**

Listed available models via `GET /openai/v1/models`, identified `qwen/qwen3.8-27b` as the available general-purpose chat model, and reduced `max_tokens` from 1024 to 512 to stay within the OTPM rate limit of 1000.

---

### 5. `DROP TABLE IF EXISTS document_chunks` in migrations

**What went wrong:**

During the schema migration from pgvector to full-text search, the migration dropped and recreated the `document_chunks` table on every startup — wiping all indexed chunks and leaving documents in `ready` state with 0 chunks.

**Fix applied:**

Changed migrations to use `CREATE TABLE IF NOT EXISTS` + `ALTER TABLE ADD COLUMN IF NOT EXISTS` / `DROP COLUMN IF EXISTS` for idempotent schema evolution. Added startup recovery that also re-indexes `ready` documents with 0 chunks.

---

## Main Interaction Style

Claude Code was given the take-home PDF and instructed to plan then implement. The session used:
- **Plan mode** for architecture design (approved by user before coding started)
- **Parallel tool calls** for file writes where order didn't matter
- **AskUserQuestion** for the two key decisions that required user input (embeddings choice, streaming)
- **Browser screenshots** from the user to identify and fix runtime errors
- **Iterative debugging** — each crash produced a log that was read and acted on

No ready-made RAG template or starter kit was used. Every file was written from scratch.

## Final Stack (vs. Original Plan)

| Concern | Original Plan | Final Implementation |
|---|---|---|
| Embeddings | `@xenova/transformers` local ONNX | Removed — no embeddings |
| Retrieval | pgvector cosine similarity | PostgreSQL FTS (`tsvector` / `ts_rank_cd`) |
| PDF parsing | `pdfjs-dist` | `pdftotext` (poppler subprocess) |
| LLM | Anthropic Claude | Groq (`qwen/qwen3.8-27b`) |
| DB | Postgres + pgvector | Postgres (no extensions needed) |
