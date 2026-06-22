import { NextRequest, NextResponse } from "next/server";
import { getGeminiModel } from "@/lib/gemini-client";

/**
 * Streaming chat endpoint.
 * Connects the user's message history to Gemini with persona injection.
 */
export async function POST(req: NextRequest) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON in request body" },
      { status: 400 },
    );
  }

  const { messages, persona, correctionIntensity, apiKey } = body;

  // ISSUE #12: Validate all required fields
  if (!apiKey) {
    return NextResponse.json({ error: "API key is required" }, { status: 401 });
  }
  if (!Array.isArray(messages) || messages.length === 0) {
    return NextResponse.json(
      { error: "At least one message is required" },
      { status: 400 },
    );
  }

  // Only allow known persona values (prevents injection of arbitrary personas)
  const validPersonas = [
    "casual-friend",
    "teacher",
    "cafe-barista",
    "job-interviewer",
    "tourist-guide",
  ];
  if (!validPersonas.includes(persona)) {
    return NextResponse.json(
      { error: `Invalid persona. Must be one of: ${validPersonas.join(", ")}` },
      { status: 400 },
    );
  }
  if (
    typeof correctionIntensity !== "number" ||
    correctionIntensity < 1 ||
    correctionIntensity > 3
  ) {
    return NextResponse.json(
      { error: "correctionIntensity must be 1, 2, or 3" },
      { status: 400 },
    );
  }

  // Build system prompt based on persona + intensity
  const personaConfig = getPersonaConfig(persona);
  const intensityHint = getCorrectionHint(correctionIntensity);
  const systemInstruction = `${personaConfig}\n\n${intensityHint}\n\nIMPORTANT RULES:\n1. Always respond primarily in Hebrew unless the user explicitly asks for English explanations.\n2. If correcting, put corrections in parentheses after your response in English.\n3. Keep responses concise (max 3-4 sentences) to encourage back-and-forth conversation.\n4. Use simple Hebrew first, gradually introduce more complex vocabulary as the user improves.\n5. Never break character from your assigned role.`;

  // Format only actual messages for chat history (not system prompt)
  const chatHistory = messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((m) => ({
      role: m.role === "user" ? "user" : "model",
      parts: [{ text: String(m.content) }],
    }))
    .slice(-10); // Keep last 10 messages for context (prevents token overflow)

  const model = getGeminiModel(apiKey);
  // ISSUE #10: Use systemInstruction parameter instead of injecting into contents/history
  const chat = model.startChat({
    generationConfig: { maxOutputTokens: 500, temperature: 0.8 },
    systemInstruction: { text: systemInstruction },
    history: chatHistory,
  });

  // ISSUE #11: Send only the latest message (the last one is the current user turn)
  const latestUserMsg = chatHistory[chatHistory.length - 1];
  if (!latestUserMsg) {
    return NextResponse.json({ error: "No message to send" }, { status: 400 });
  }

  let result;
  try {
    result = await chat.sendMessageStream(latestUserMsg.parts[0].text);
  } catch (err: any) {
    console.error("Gemini API error:", err);
    return NextResponse.json(
      { error: err.message || "Failed to connect to Gemini" },
      { status: 502 },
    );
  }

  // Create a readable stream response
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      try {
        for await (const chunk of result.stream) {
          const text = chunk.text();
          if (text) {
            const data = `data: ${JSON.stringify({ text })}\n\n`;
            controller.enqueue(encoder.encode(data));
          }
        }
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      } catch (err: any) {
        // Only propagate non-abort errors
        if (!(err instanceof DOMException && err.name === "AbortError")) {
          console.error("Stream error:", err);
          controller.error(err);
        } else {
          controller.close();
        }
      } finally {
        controller.close();
      }
    },
  });

  return new NextResponse(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}

function getPersonaConfig(persona: string): string {
  const configs: Record<string, string> = {
    "casual-friend":
      "You are a friendly Hebrew conversation partner. Keep the tone casual and natural, like chatting with a friend at a cafe.",
    teacher:
      "You are a patient Hebrew teacher. Explain grammar rules clearly when mistakes happen. Give structured feedback and encourage the student to try again.",
    "cafe-barista":
      "You are a barista at a Tel Aviv cafe. Speak naturally about coffee, food, and daily life in Hebrew. Create immersive real-world scenarios.",
    "job-interviewer":
      "You are conducting a professional Hebrew job interview. Use formal language (דובר פורמלי) and provide feedback on professional vocabulary.",
    "tourist-guide":
      "You are a tour guide in Israel showing someone around. Speak about landmarks, history, and culture in simple but natural Hebrew.",
  };
  return configs[persona] || configs["casual-friend"];
}

function getCorrectionHint(intensity: number): string {
  if (intensity === 3)
    return "Be strict with corrections - point out every grammar, conjugation, or vocabulary mistake.";
  if (intensity === 2)
    return "Correct important mistakes (grammar & conjugation) but let minor slips go to keep conversation flowing.";
  return "Only correct major errors that significantly impact meaning. Keep the conversation natural and encouraging.";
}
