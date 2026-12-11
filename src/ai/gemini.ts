import { GoogleGenAI, type Schema } from '@google/genai';

const DEFAULT_MODEL_CANDIDATES = [
  'gemini-flash-latest',
  'gemini-3-flash-preview',
  'gemini-2.5-flash',
] as const;

/**
 * Resolves the Gemini API key across all environment variable names used
 * by the repo docs, Vercel configuration, and the @google/genai SDK.
 */
export function getGeminiApiKey(): string | undefined {
  const candidates = [
    process.env.GEMINI_API_KEY,
    process.env.GOOGLE_AI_API_KEY,
    process.env.GOOGLE_GENAI_API_KEY,
    process.env.GOOGLE_API_KEY,
  ];

  for (const value of candidates) {
    const trimmed = value?.trim();
    if (trimmed) {
      return trimmed;
    }
  }

  return undefined;
}

/**
 * Creates a Gemini client lazily at request time using the resolved API key.
 */
export function getGeminiClient(): GoogleGenAI {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error(
      'Missing Gemini API key. Configure GEMINI_API_KEY or GOOGLE_AI_API_KEY.'
    );
  }
  return new GoogleGenAI({ apiKey });
}

function isModelNotFoundError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const err = error as { status?: number; message?: string };
  if (err.status === 404) {
    return true;
  }
  const message = err.message ?? '';
  return message.includes('NOT_FOUND') || message.includes('is not found for API version');
}

function parseJsonResponse<T>(rawText: string): T {
  const trimmed = rawText.trim();
  const stripped = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (!stripped) {
    throw new Error('Empty JSON response from Gemini API.');
  }

  return JSON.parse(stripped) as T;
}

/**
 * Invokes Gemini with structured JSON output, falling back across valid Flash
 * model IDs only when a model identifier returns 404/NOT_FOUND.
 */
export async function generateStructuredJson<T>(
  prompt: string,
  responseSchema: Schema
): Promise<T> {
  const client = getGeminiClient();
  const configuredModel = process.env.GEMINI_MODEL?.trim();
  const modelsToTry = configuredModel
    ? [configuredModel, ...DEFAULT_MODEL_CANDIDATES.filter((m) => m !== configuredModel)]
    : [...DEFAULT_MODEL_CANDIDATES];

  let lastError: unknown;
  for (let i = 0; i < modelsToTry.length; i++) {
    const model = modelsToTry[i];
    try {
      const response = await client.models.generateContent({
        model,
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema,
        },
      });
      return parseJsonResponse<T>(response.text ?? '');
    } catch (error) {
      lastError = error;
      if (isModelNotFoundError(error) && i < modelsToTry.length - 1) {
        continue;
      }
      throw error;
    }
  }

  throw lastError;
}
