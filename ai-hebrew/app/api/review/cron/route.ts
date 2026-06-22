import { NextResponse } from "next/server";

/**
 * Vercel Cron Job endpoint.
 * Triggered automatically every day at 2:00 AM UTC (see vercel.json).
 *
 * NOTE on Vercel cron auth:
 * Vercel sends an `Authorization` header with the Bearer token you configure
 * in the dashboard under "Cron Jobs". You do NOT need a separate CRON_SECRET
 * env variable. Configure the token directly in your Vercel project settings →
 * Cron Jobs → set the Authorization Token there.
 */
export async function GET(req: Request) {
  // Verify the request is from Vercel cron (token matches what you set in dashboard)
  const expectedToken = process.env.VERCEL_CRON_AUTH;
  if (expectedToken) {
    const authHeader = req.headers.get("Authorization");
    if (
      !authHeader ||
      !authHeader.startsWith("Bearer ") ||
      authHeader.slice(7) !== expectedToken
    ) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.error("GEMINI_API_KEY not set in environment");
    return NextResponse.json(
      { error: "API key not configured" },
      { status: 500 },
    );
  }

  // In a production app, you would:
  // 1. Query your database for users who haven't had a review in the last 24h
  // 2. For each user, fetch their messages from the past 24-48 hours
  // 3. Call generateFlashcardsFromTranscript() for each user
  // 4. Save new flashcards to the database

  const today = new Date().toISOString();
  console.log(`[Cron] Flashcard review triggered at ${today}`);

  return NextResponse.json({
    status: "ok",
    message:
      "Cron job executed. In production, this analyzes user transcripts and generates flashcards automatically.",
    timestamp: today,
  });
}
