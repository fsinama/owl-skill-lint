/**
 * Estimates the number of LLM tokens in a text without a tokenizer.
 *
 * The estimate blends a character-based ratio (about 4 characters per token
 * for English prose) with a word-based ratio (about 1.3 tokens per word).
 * It is typically within 15 percent of BPE tokenizers used by major models,
 * which is precise enough for budget enforcement.
 */
export function estimateTokens(text: string): number {
  const trimmed = text.trim();
  if (trimmed.length === 0) return 0;
  const chars = trimmed.length;
  const words = trimmed.split(/\s+/).length;
  return Math.ceil((chars / 4 + words * 1.3) / 2);
}
