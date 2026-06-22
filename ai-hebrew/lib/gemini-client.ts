import { GoogleGenAI } from "@google/genai";

/**
 * Get a Gemini model instance for streaming chat.
 */
export function getGeminiModel(apiKey: string) {
  const genai = new GoogleGenAI({ apiKey });
  return genai.getGenerativeModel({ model: "gemini-2.0-flash" });
}

/**
 * Token estimation helper.
 * Approximate tokens per character: ~1 char ≈ 1 token for English, ~2 chars ≈ 1 token for Hebrew/Unicode.
 */
function estimateTokens(text: string): number {
  const utf16CodePoints = [...text].length;
  // Rough heuristic: ASCII ≈ 1 token/char, non-ASCII ≈ 0.5 tokens/char
  let asciiChars = 0;
  for (const char of text) {
    if (char.charCodeAt(0) < 128) asciiChars++;
  }
  return Math.ceil(asciiChars + (utf16CodePoints - asciiChars) * 0.5);
}

export async function generateFlashcardsFromTranscript(
  apiKey: string,
  messages: Array<{ role: "user" | "assistant"; content: string }>,
): Promise<
  Array<{
    word: string;
    translation: string;
    contextSentence: string;
    correction?: string;
    concept?: string;
  }>
> {
  const genai = new GoogleGenAI({ apiKey });

  // ISSUE #15: Token-aware transcript capping to stay within Gemini's input limits
  // gemini-2.0-flash supports up to ~32K input tokens; we cap at ~24K to leave room for the prompt itself
  const MAX_TOKENS = 24_000;
  let totalTokens = 0;
  const userMessages = messages.filter((m) => m.role === "user").reverse(); // newest first
  const selectedMessages: Array<{
    role: "user" | "assistant";
    content: string;
  }> = [];

  for (const msg of userMessages) {
    const msgTokens = estimateTokens(msg.content);
    if (totalTokens + msgTokens > MAX_TOKENS && selectedMessages.length > 0)
      break;
    totalTokens += msgTokens;
    selectedMessages.push({ role: msg.role, content: msg.content });
    if (selectedMessages.length >= 50) break; // hard cap at 50 messages regardless
  }

  const transcriptSummary = selectedMessages
    .map((m) => `${m.content}`)
    .join("\n");

  // Build the analysis prompt
  const systemPrompt = `You are a Hebrew language learning expert. Analyze this conversation transcript and identify the most important learning opportunities for the student.

TRANSCRIPT:
${transcriptSummary}

Return a JSON array of flashcards with the following structure for EACH of the most important learning points (aim for 5-10 cards):
[
  {
    "word": "<the Hebrew word or phrase>",
    "translation": "<English meaning>",
    "contextSentence": "<A full example sentence showing correct usage>",
    "correction": "<What the student got wrong, if applicable (omit if this is just vocabulary)>",
    "concept": "<Grammar concept like 'past tense', 'plural form', 'gender agreement' etc.>"
  }
]

CRITICAL RULES:
- Focus on CONJUGATION errors and GRAMMAR patterns the student struggles with
- Prioritize words/phrases the student used incorrectly multiple times
- Include both vocabulary gaps AND grammatical mistakes
- Each card should teach ONE specific concept clearly
- Only include cards for things worth learning - not everything
- Make sure example sentences are natural, idiomatic Hebrew`;

  const result = await genai.models.generateContent({
    model: "gemini-2.0-flash",
    contents: [{ role: "user", parts: [{ text: systemPrompt }] }],
    generationConfig: { temperature: 0.3 },
  });

  // Parse the JSON from the response
  const content = result.response.text();

  // ISSUE #16: Strip markdown code fences before parsing (Gemini often wraps output in ```json ...)
  let jsonStr = content;
  const fenceMatch = content.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  if (fenceMatch) jsonStr = fenceMatch[1].trim();

  const arrayMatch = jsonStr.match(/\[[\s\S]*\]/);
  if (!arrayMatch) return [];

  try {
    return JSON.parse(arrayMatch[0]);
  } catch {
    console.error("Failed to parse flashcard JSON:", jsonStr);
    return [];
  }
}
