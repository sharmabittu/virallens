import type { FeatureExtractionPipeline } from '@xenova/transformers';

let pipelineInstance: FeatureExtractionPipeline | null = null;
let initPromise: Promise<FeatureExtractionPipeline> | null = null;

async function getPipeline(): Promise<FeatureExtractionPipeline> {
  if (pipelineInstance) return pipelineInstance;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    console.log('Loading embedding model (first run downloads ~25MB)...');
    // Dynamic import to handle ESM-only package in CJS context
    const { pipeline } = await import('@xenova/transformers');
    const pipe = await pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2');
    pipelineInstance = pipe as unknown as FeatureExtractionPipeline;
    console.log('Embedding model ready');
    return pipelineInstance;
  })();

  return initPromise;
}

function meanPool(data: number[], dims: [number, number]): number[] {
  const [seqLen, hiddenSize] = dims;
  const result = new Array(hiddenSize).fill(0) as number[];
  for (let i = 0; i < seqLen; i++) {
    for (let j = 0; j < hiddenSize; j++) {
      result[j] += data[i * hiddenSize + j];
    }
  }
  for (let j = 0; j < hiddenSize; j++) {
    result[j] /= seqLen;
  }
  return result;
}

function l2Normalize(vec: number[]): number[] {
  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0));
  return norm === 0 ? vec : vec.map((v) => v / norm);
}

export async function embed(texts: string[]): Promise<number[][]> {
  const pipe = await getPipeline();
  const results: number[][] = [];

  // Process in batches of 32 to avoid OOM
  const batchSize = 32;
  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize);
    const output = await (pipe as unknown as (texts: string[], opts: Record<string, unknown>) => Promise<{ data: Float32Array; dims: number[] }>)(batch, { pooling: 'none', normalize: false });

    // output.data is flat Float32Array, dims is [batchSize, seqLen, hiddenSize]
    const [, seqLen, hiddenSize] = output.dims;
    const totalTokens = seqLen * hiddenSize;

    for (let b = 0; b < batch.length; b++) {
      const slice = Array.from(output.data.slice(b * totalTokens, (b + 1) * totalTokens));
      const pooled = meanPool(slice, [seqLen, hiddenSize]);
      results.push(l2Normalize(pooled));
    }
  }

  return results;
}

export async function embedOne(text: string): Promise<number[]> {
  const [vec] = await embed([text]);
  return vec;
}

// Warm up model at startup
export async function warmUp(): Promise<void> {
  await getPipeline();
}
