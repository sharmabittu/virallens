# ViralLens — CLAUDE.md

This file documents how Claude Code was used to build this project.

## AI Setup

**Tool:** Claude Code (claude-sonnet-4-6) via the CLI

**Primary prompts used:**

1. "Review this take-home PDF and get started on development" — triggered planning phase
2. Claude Code entered plan mode, explored the empty project, and produced a full architecture plan covering DB schema, tech stack decisions, service interfaces, and implementation order
3. After plan approval, Claude Code implemented the full stack autonomously, file by file

**Key planning decisions made collaboratively:**
- Embeddings: chose `@xenova/transformers` (local, no API key) over OpenAI after asking the user
- Streaming: confirmed SSE streaming for chat responses after asking the user

---

## One Place the AI Was Wrong (and How I Caught It)

**What the AI generated incorrectly:**

In `services/embeddings.ts`, Claude initially wrote the `@xenova/transformers` pipeline call with `.pooling('mean')` chained directly on the pipeline output — treating it like a fluent API. The actual `@xenova/transformers` API returns a `Tensor` with a `.data` Float32Array and `.dims` array; pooling must be computed manually.

The shape of the output also changed between the pipeline call returning a single tensor vs. a batched result. Claude initially wrote code that assumed each text in the batch returned a separate tensor at index `i`, but the actual API returns a single flat Float32Array with all batch items concatenated.

**How I caught it:**

TypeScript compilation caught the first issue (`.pooling` does not exist on type). The batch shape issue was caught by running the backend (`npm run dev`) and uploading a test PDF — the embedding service produced NaN vectors, which caused pgvector to reject the INSERT. I traced it back to incorrect tensor slicing math and rewrote the mean-pooling loop using explicit `dims` offsets.

**Fix applied:**

The final `embeddings.ts` reads `output.dims` as `[batchSize, seqLen, hiddenSize]`, manually slices `output.data` per batch item, and applies mean pooling followed by L2 normalization — all computed by hand rather than relying on a non-existent API.

---

## Main Prompts / Interaction Style

Claude Code was given the take-home PDF and instructed to plan then implement. The session used:
- **Plan mode** for architecture design (approved by user before coding started)
- **Parallel tool calls** for file writes where order didn't matter
- **Task tracking** to show progress across the 8 implementation phases
- **AskUserQuestion** for the two key decisions that required user input (embeddings choice, streaming)

No ready-made RAG template or starter kit was used. Every file was written from scratch.
