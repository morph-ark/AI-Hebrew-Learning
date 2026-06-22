import { NextRequest, NextResponse } from "next/server";
import { generateFlashcardsFromTranscript } from "@/lib/gemini-client";

/**
 * Flashcard generation endpoint.
 * Analyzes the last chat messages and returns new flashcards.
 */
export async function POST(req: NextRequest) {
  const body = await req.json();
  const { messages, apiKey }: { messages: Array<{ role: "user" | "assistant"; content: string }>; apiKey: string } = body;

  if (!apiKey) {
    return NextResponse.json({ error: "API key required" }, { status: 401 });
  }

  if (!messages || messages.length === 0) {
    return NextResponse.json({ cards: [], message: "No messages to analyze." });
  }

  try {
    const cards = await generateFlashcardsFromTranscript(apiKey, messages);
    return NextResponse.json({ cards, count: cards.length });
  } catch (err) {
    console.error("Flashcard generation error:", err);
    return NextResponse.json({ error: "Failed to generate flashcards", cards: [] }, { status: 500 });
  }
}
