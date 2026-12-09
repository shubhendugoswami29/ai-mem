import type { AiMemConfig } from "./types.ts";

export type EmbeddingProviderName = "auto" | "ollama" | "openai" | "gemini" | "local-hash" | "none";

export interface EmbeddingResult {
  provider: string;
  dims: number;
  vector: Float32Array;
}

const LOCAL_DIMS = 256;

function fnv1a32(str: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Deterministic zero-dependency local semantic projection using word stems +
 * character 3-grams/4-grams hashed into a 256-dim L2-normalized Float32Array.
 * Captures morphological similarity ("auth" <-> "authentication", "caching" <-> "cache")
 * in <1ms with zero external models or network calls.
 */
export function computeLocalEmbedding(text: string, dims = LOCAL_DIMS): Float32Array {
  const vec = new Float32Array(dims);
  const normalized = text
    .toLowerCase()
    .replace(/[^a-z0-9_./-]+/g, " ")
    .trim();

  if (!normalized) return vec;

  const words = normalized.split(/\s+/).filter((w) => w.length >= 2);
  for (const word of words) {
    // Whole word feature (higher weight)
    const wHash = fnv1a32(`w:${word}`);
    const wSign = (wHash & 1) === 0 ? 1 : -1;
    vec[(wHash >>> 1) % dims] = (vec[(wHash >>> 1) % dims] ?? 0) + 2.0 * wSign;

    // Simple prefix stem (first 4-6 chars)
    if (word.length >= 5) {
      const stem = word.slice(0, Math.min(word.length - 1, 5));
      const sHash = fnv1a32(`s:${stem}`);
      const sSign = (sHash & 1) === 0 ? 1 : -1;
      vec[(sHash >>> 1) % dims] = (vec[(sHash >>> 1) % dims] ?? 0) + 1.4 * sSign;
    }

    // Character 3-grams for fuzzy/morphological overlap
    const padded = `^${word}$`;
    for (let i = 0; i <= padded.length - 3; i++) {
      const gram = padded.slice(i, i + 3);
      const gHash = fnv1a32(`g:${gram}`);
      const gSign = (gHash & 1) === 0 ? 1 : -1;
      vec[(gHash >>> 1) % dims] = (vec[(gHash >>> 1) % dims] ?? 0) + 0.6 * gSign;
    }
  }

  return l2Normalize(vec);
}

export function l2Normalize(vec: Float32Array): Float32Array {
  let normSq = 0;
  for (let i = 0; i < vec.length; i++) {
    const v = vec[i]!;
    normSq += v * v;
  }
  if (normSq === 0) return vec;
  const invNorm = 1 / Math.sqrt(normSq);
  const out = new Float32Array(vec.length);
  for (let i = 0; i < vec.length; i++) {
    out[i] = vec[i]! * invNorm;
  }
  return out;
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
  }
  return dot;
}

export function float32ToBuffer(vec: Float32Array): Uint8Array {
  return new Uint8Array(vec.buffer, vec.byteOffset, vec.byteLength);
}

export function bufferToFloat32(buf: Uint8Array): Float32Array {
  const copy = new Uint8Array(buf.byteLength);
  copy.set(buf);
  return new Float32Array(copy.buffer);
}

export async function computeEmbedding(
  text: string,
  config?: AiMemConfig
): Promise<EmbeddingResult> {
  const provider =
    (process.env.AI_MEM_EMBEDDINGS_PROVIDER as EmbeddingProviderName) ||
    config?.embeddings?.provider ||
    "local-hash";

  if (provider === "none") {
    return { provider: "none", dims: 0, vector: new Float32Array(0) };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);

  try {
    if (provider === "ollama") {
      const url = `${config?.observer.ollamaUrl || "http://127.0.0.1:11434"}/api/embeddings`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          model: config?.embeddings?.model || "nomic-embed-text",
          prompt: text.slice(0, 4000),
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { embedding?: number[] };
        if (Array.isArray(data.embedding) && data.embedding.length > 0) {
          const vec = l2Normalize(new Float32Array(data.embedding));
          return { provider: "ollama", dims: vec.length, vector: vec };
        }
      }
    }

    if (provider === "openai" && process.env.OPENAI_API_KEY) {
      const res = await fetch("https://api.openai.com/v1/embeddings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: config?.embeddings?.model || "text-embedding-3-small",
          input: text.slice(0, 6000),
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { data?: Array<{ embedding?: number[] }> };
        const arr = data.data?.[0]?.embedding;
        if (Array.isArray(arr) && arr.length > 0) {
          const vec = l2Normalize(new Float32Array(arr));
          return { provider: "openai", dims: vec.length, vector: vec };
        }
      }
    }

    if (provider === "gemini" && process.env.GEMINI_API_KEY) {
      const model = config?.embeddings?.model || "text-embedding-004";
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:embedContent?key=${process.env.GEMINI_API_KEY}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            content: { parts: [{ text: text.slice(0, 6000) }] },
          }),
        }
      );
      if (res.ok) {
        const data = (await res.json()) as { embedding?: { values?: number[] } };
        const arr = data.embedding?.values;
        if (Array.isArray(arr) && arr.length > 0) {
          const vec = l2Normalize(new Float32Array(arr));
          return { provider: "gemini", dims: vec.length, vector: vec };
        }
      }
    }
  } catch {
    // Gracefully fall back to local-hash embedding
  } finally {
    clearTimeout(timer);
  }

  const localVec = computeLocalEmbedding(text);
  return { provider: "local-hash", dims: localVec.length, vector: localVec };
}
