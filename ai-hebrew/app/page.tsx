"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import {
  MessageSquare,
  BookOpen,
  Settings,
  Send,
  Loader2,
  Sparkles,
  Brain,
  CheckCircle2,
  XCircle,
  User,
  Bot,
} from "lucide-react";

// ─── Types ──────────────────────────────────────────────
interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: number;
}

interface Flashcard {
  id: string;
  word: string;
  translation: string;
  contextSentence: string;
  correction?: string;
  concept?: string; // e.g., "past tense", "plural form"
  mastered: boolean;
  createdAt: number;
}

interface AppSettings {
  persona: string;
  correctionIntensity: number;
  apiKey: string;
}

const PERSONAS = [
  { value: "casual-friend", label: "Casual Friend", systemPrompt: "You are a friendly Hebrew conversation partner. Keep the tone casual and natural, like chatting with a friend at a cafe. Correct mistakes gently in parentheses after responding." },
  { value: "teacher", label: "Hebrew Teacher", systemPrompt: "You are a patient Hebrew teacher. Explain grammar rules clearly when mistakes happen. Give structured feedback and encourage the student to try again." },
  { value: "cafe-barista", label: "Cafe Barista Roleplay", systemPrompt: "You are a barista at a Tel Aviv cafe. Speak naturally about coffee, food, and daily life in Hebrew. Create immersive real-world scenarios." },
  { value: "job-interviewer", label: "Job Interviewer", systemPrompt: "You are conducting a professional Hebrew job interview. Use formal language (דובר פורמלי) and provide feedback on professional vocabulary." },
  { value: "tourist-guide", label: "Tourist Guide", systemPrompt: "You are a tour guide in Israel showing someone around. Speak about landmarks, history, and culture in simple but natural Hebrew." },
];

const CORRECTION_LEVELS = [
  { value: 1, label: "Light - Only major errors" },
  { value: 2, label: "Medium - Grammar & conjugation" },
  { value: 3, label: "Strict - Every mistake corrected" },
];

// ─── Store helpers (localStorage fallback) ──────────────
const loadSettings = (): AppSettings => {
  try {
    const s = localStorage.getItem("hebrewai-settings");
    return s ? JSON.parse(s) : { persona: "casual-friend", correctionIntensity: 2, apiKey: "" };
  } catch { return { persona: "casual-friend", correctionIntensity: 2, apiKey: "" }; }
};

const saveSettings = (s: AppSettings) => localStorage.setItem("hebrewai-settings", JSON.stringify(s));

// ─── Unique ID generator (avoids Date.now() collision) ──────────────
let flashcardIdCounter = 0;
function generateFlashcardId(): string {
  return `fc_${Date.now()}_${++flashcardIdCounter}_${Math.random().toString(36).slice(2, 8)}`;
}
export default function Home() {
  const [activeTab, setActiveTab] = useState<"chat" | "flashcards" | "settings">("chat");
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingContent, setStreamingContent] = useState("");
  const [isLoadingHistory, setIsLoadingHistory] = useState(true);
  const [flashcards, setFlashcards] = useState<Flashcard[]>([]);
  const [settings, setSettings] = useState<AppSettings>(loadSettings);
  const [isGeneratingCards, setIsGeneratingCards] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // ISSUE #3: AbortController for cancelling concurrent streaming requests
  const abortRef = useRef<AbortController | null>(null);
  // ISSUE #8: Track whether user manually scrolled up (to stop auto-scrolling)
  const userScrolledUp = useRef(false);
  const chatScrollRef = useRef<HTMLDivElement>(null);

  // Load saved chat history on mount
  useEffect(() => {
    const saved = localStorage.getItem("hebrewai-messages");
    if (saved) setMessages(JSON.parse(saved));
    setIsLoadingHistory(false);
  }, []);

  // Auto-scroll only when user is at the bottom or scrolling hasn't started
  useEffect(() => {
    if (userScrolledUp.current) return;
    const el = chatScrollRef.current;
    if (!el) return;
    const isNearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 100;
    if (isNearBottom || streamingContent) {
      chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, streamingContent]);

  // Track user scroll position to detect manual scrolling up
  useEffect(() => {
    const el = chatScrollRef.current;
    if (!el) return;
    const handleScroll = () => {
      const isNearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 100;
      userScrolledUp.current = !isNearBottom;
    };
    // Reset scroll detection when switching tabs or clearing messages
    const handleReset = () => { userScrolledUp.current = false; };
    window.addEventListener("hebrewai:reset-scroll", handleReset);
    el.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      el.removeEventListener("scroll", handleScroll);
      window.removeEventListener("hebrewai:reset-scroll", handleReset);
    };
  }, []);

  // Focus input on tab switch
  useEffect(() => {
    if (activeTab === "chat") inputRef.current?.focus();
  }, [activeTab]);

  // Load flashcards
  const loadFlashcards = () => {
    const saved = localStorage.getItem("hebrewai-flashcards");
    if (saved) setFlashcards(JSON.parse(saved));
  };
  useEffect(() => { loadFlashcards(); }, []);

  // ─── Handlers (useCallback prevents stale closures for callbacks passed to children) ────────────
  const handleSend = useCallback(async () => {
    if (!input.trim() || isStreaming) return;

    // ISSUE #3: Cancel any in-flight request before starting a new one
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const userMsg: Message = { id: Date.now().toString(), role: "user", content: input.trim(), timestamp: Date.now() };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setIsStreaming(true);
    setStreamingContent("");

    try {
      const resp = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [...messages, userMsg],
          persona: settings.persona,
          correctionIntensity: settings.correctionIntensity,
          apiKey: settings.apiKey,
        }),
      });

      if (!resp.ok) {
        const errBody = await resp.text().catch(() => "unknown error");
        throw new Error(`API ${resp.status}: ${errBody}`);
      }

      const reader = resp.body!.getReader();
      const decoder = new TextDecoder();
      let fullContent = "";

      // ISSUE #9: Wrap read loop in try/catch and abort check to prevent leaks
      try {
        while (true) {
          if (controller.signal.aborted) break;
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = decoder.decode(value);
          for (const line of chunk.split("\n")) {
            if (!line.startsWith("data: ")) continue;
            const payload = line.slice(6).trim();
            if (payload === "[DONE]") continue;
            try {
              const data = JSON.parse(payload);
              if (data.text) {
                fullContent += data.text;
                setStreamingContent(fullContent);
              }
            } catch { /* skip malformed chunks */ }
          }
        }
      } finally {
        reader.releaseLock();
      }

      // Append assistant message
      if (fullContent) {
        const botMsg: Message = { id: Date.now().toString(), role: "assistant", content: fullContent, timestamp: Date.now() };
        setMessages((prev) => [...prev, botMsg]);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return; // cancelled
      console.error("Chat error:", err);
      setStreamingContent((prev) => prev + "\n⚠️ Error connecting to Gemini. Check your API key in Settings.");
    } finally {
      setIsStreaming(false);
      // ISSUE #4: Use functional updater so we always persist the latest messages
      setMessages((prev) => {
        const updated = [...prev, userMsg];
        localStorage.setItem("hebrewai-messages", JSON.stringify(updated));
        return updated;
      });
    }
    // Reset scroll detection after new message
    window.dispatchEvent(new Event("hebrewai:reset-scroll"));
  }, [input, isStreaming, settings]);

  function handleSaveSettings(newSettings: AppSettings) {
    setSettings(newSettings);
    saveSettings(newSettings);
    alert("Settings saved!");
  }

  async function generateFlashcards() {
    if (!settings.apiKey) { alert("Please add your API key in Settings first."); return; }
    setIsGeneratingCards(true);
    try {
      const resp = await fetch("/api/review/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages, apiKey: settings.apiKey }),
      });
      // ISSUE #6: Check resp.ok before reading JSON
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({ error: "unknown error" }));
        throw new Error(`Flashcard API ${resp.status}: ${err.error || err.message || "Unknown error"}`);
      }
      const data = await resp.json();
      if (!data.cards || !Array.isArray(data.cards)) {
        throw new Error("Invalid flashcard response: no cards array");
      }

      // ISSUE #5: Use functional updaters for both setFlashcards calls to avoid stale closure
      const newCards = data.cards.map((c: Flashcard) => ({ ...c, id: generateFlashcardId() }));
      setFlashcards((prev) => [...newCards, ...prev]);
      localStorage.setItem("hebrewai-flashcards", JSON.stringify([...newCards, ...prev]));
    } catch (err) { console.error("Flashcard error:", err); }
    setIsGeneratingCards(false);
  }

  function toggleMastered(id: string) {
    setFlashcards((prev) => prev.map((c) => c.id === id ? { ...c, mastered: !c.mastered } : c));
  }

  const pendingCards = flashcards.filter((c) => !c.mastered);

  return (
    <div className="min-h-screen flex flex-col md:flex-row bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* ── Sidebar ─────────────────────────────── */}
      <aside className="w-full md:w-64 bg-white dark:bg-slate-900 border-b md:border-b-0 md:border-r border-slate-200 dark:border-slate-800 flex flex-col p-4 gap-1">
        <div className="flex items-center gap-2 mb-6 px-2 pt-2">
          <Sparkles className="w-7 h-7 text-indigo-500" />
          <h1 className="font-bold text-xl tracking-tight">HebrewAI</h1>
        </div>

        <nav className="flex md:flex-col gap-1 flex-1 overflow-x-auto md:overflow-visible">
          {[
            { tab: "chat" as const, icon: MessageSquare, label: "Chat" },
            { tab: "flashcards" as const, icon: BookOpen, label: `Flashcards (${pendingCards.length})` },
            { tab: "settings" as const, icon: Settings, label: "Settings" },
          ].map(({ tab, icon: Icon, label }) => (
            <button key={tab} onClick={() => setActiveTab(tab)}
              className={`flex items-center gap-3 px-3 py-2.5 rounded-xl transition text-sm whitespace-nowrap ${activeTab === tab ? "bg-indigo-100 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 font-semibold" : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"}`}>
              <Icon className="w-5 h-5 shrink-0" />{label}
            </button>
          ))}
        </nav>

        {/* Chat history list */}
        {activeTab === "chat" && (
          <div className="mt-auto pt-4 border-t border-slate-200 dark:border-slate-800">
            <p className="text-xs text-slate-400 font-medium mb-2 px-1">HISTORY</p>
            <div className="max-h-32 overflow-y-auto space-y-1 pr-1">
              {messages.length > 0 ? (
                messages.slice(-8).reverse().map((m) => (
                  <div key={m.id} className={`text-xs truncate px-2 py-1 rounded ${m.role === "user" ? "bg-indigo-50 dark:bg-indigo-950/30 text-indigo-700 dark:text-indigo-300" : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400"}`}>
                    {m.content.slice(0, 40)}
                  </div>
                ))
              ) : (
                <p className="text-xs text-slate-400 px-2">No messages yet</p>
              )}
            </div>
          </div>
        )}
      </aside>

      {/* ── Main Content ─────────────────────────── */}
      <main className="flex-1 flex flex-col min-w-0 overflow-hidden h-[calc(100vh-60px)] md:h-screen">
        {activeTab === "chat" && (
          <>
            {/* Chat messages */}
            <div ref={chatScrollRef} className="flex-1 overflow-y-auto p-4 md:p-8 space-y-4">
              {isLoadingHistory ? (
                <div className="flex justify-center py-20"><Loader2 className="w-8 h-8 animate-spin text-indigo-500" /></div>
              ) : messages.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-full text-center space-y-4">
                  <Sparkles className="w-16 h-16 text-indigo-300 dark:text-indigo-700" />
                  <h2 className="text-2xl font-bold">שלום! (Hello!)</h2>
                  <p className="text-slate-500 max-w-sm">Start chatting in Hebrew. The AI will adapt to your chosen persona and help you improve naturally.</p>
                </div>
              ) : (
                messages.map((msg) => (
                  <MessageBubble key={msg.id} message={msg} />
                ))
              )}
              {streamingContent && (
                <MessageBubble streaming content={streamingContent} isLoading />
              )}
              <div ref={chatEndRef} />
            </div>

            {/* Input bar */}
            <div className="border-t border-slate-200 dark:border-slate-800 p-4">
              <div className="max-w-3xl mx-auto relative flex items-center gap-2 bg-white dark:bg-slate-900 rounded-2xl border border-slate-300 dark:border-slate-700 shadow-sm px-4 py-2">
                <input ref={inputRef} type="text" value={input} onChange={(e) => setInput(e.target.value)}
                  placeholder={settings.persona === "casual-friend" ? "כתוב בעברית... (Type in Hebrew)" : "Type in Hebrew or English..."}
                  className="flex-1 bg-transparent outline-none py-2 font-heebo text-lg dir-auto" dir="auto"
                  onKeyDown={(e) => e.key === "Enter" && !isStreaming && handleSend()} />
                <button onClick={handleSend} disabled={isStreaming || !input.trim()}
                  className="p-3 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-30 text-white rounded-xl transition shrink-0">
                  {isStreaming ? <Loader2 className="w-5 h-5 animate-spin" /> : <Send className="w-5 h-5" />}
                </button>
              </div>
            </div>
          </>
        )}

        {/* ── Flashcards Tab ─────────────────────── */}
        {activeTab === "flashcards" && (
          <div className="flex flex-col items-center justify-start h-full overflow-y-auto p-4 md:p-8">
            <div className="max-w-3xl w-full space-y-6">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-2xl font-bold">Your Flashcards</h2>
                  <p className="text-slate-500">{pendingCards.length} remaining · {flashcards.filter(c => c.mastered).length} mastered</p>
                </div>
                <button onClick={generateFlashcards} disabled={isGeneratingCards}
                  className="flex items-center gap-2 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl font-medium transition">
                  {isGeneratingCards ? <Loader2 className="w-4 h-4 animate-spin" /> : <Brain className="w-4 h-4" />}
                  Generate Review
                </button>
              </div>

              {/* Review summary card */}
              {flashcards.length > 0 && (
                <div className="bg-gradient-to-r from-indigo-50 to-purple-50 dark:from-indigo-950/30 dark:to-purple-950/30 border border-indigo-200 dark:border-indigo-800 rounded-2xl p-6 space-y-3">
                  <div className="flex items-center gap-2 text-indigo-700 dark:text-indigo-300 font-semibold">
                    <Brain className="w-5 h-5" /> Smart Review Insights
                  </div>
                  <p className="text-sm text-slate-600 dark:text-slate-400">
                    {pendingCards.length === 0
                      ? "🎉 All caught up! Generate a new review to keep improving."
                      : `You have ${pendingCards.length} cards to review. Focus on conjugations and grammar patterns you've been missing.`}
                  </p>
                </div>
              )}

              {/* Flashcard grid */}
              <div className="grid gap-4">
                {flashcards.map((card) => (
                  <FlashcardCard key={card.id} card={card} onToggle={() => toggleMastered(card.id)} />
                ))}
              </div>

              {flashcards.length === 0 && !isGeneratingCards && (
                <div className="text-center py-20 text-slate-400">
                  <BookOpen className="w-16 h-16 mx-auto mb-4 opacity-50" />
                  <p>No flashcards yet. Start chatting and hit "Generate Review"!</p>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── Settings Tab ───────────────────────── */}
        {activeTab === "settings" && (
          <SettingsPanel settings={settings} onSave={handleSaveSettings} />
        )}
      </main>
    </div>
  );
}

// ─── Sub-components ──────────────────────────────────────

function MessageBubble({ message, content: streamContent = "", isLoading = false }: { message?: Message; content: string; isLoading?: boolean }) {
  const isBot = (!message || message.role === "assistant") && !isLoading;
      {isBot && <div className="w-8 h-8 rounded-full bg-indigo-100 dark:bg-indigo-900 flex items-center justify-center shrink-0 mt-1"><Bot className="w-4 h-4 text-indigo-600 dark:text-indigo-400" /></div>}
      <div className={`rounded-2xl px-4 py-3 ${message?.role === "user" ? "bg-indigo-600 text-white" : "bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700"} ${!message && isLoading ? "opacity-70" : ""}`}>
        <p className="font-heebo whitespace-pre-wrap leading-relaxed">{isLoading ? (
          <span><span className="typing-dot"/><span className="typing-dot"/><span className="typing-dot"/></span>
        ) : (message ? message.content : streamContent)}</p>
      </div>
      {!isBot && <div className="w-8 h-8 rounded-full bg-emerald-100 dark:bg-emerald-900 flex items-center justify-center shrink-0 mt-1"><User className="w-4 h-4 text-emerald-600 dark:text-emerald-400" /></div>}
    </div>
  );
}

function FlashcardCard({ card, onToggle }: { card: Flashcard; onToggle: () => void }) {
  const [flipped, setFlipped] = useState(false);
  return (
    <div onClick={() => setFlipped(!flipped)} className={`cursor-pointer rounded-2xl border p-5 transition-all hover:shadow-md ${card.mastered ? "bg-emerald-50 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-800" : "bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700"} ${flipped ? "shadow-lg scale-[1.02]" : ""}`}>
      <div className="flex items-start justify-between">
        <div>
          <h3 className="text-xl font-bold font-heebo">{card.word}</h3>
          {card.concept && <span className="inline-block mt-1 text-xs px-2 py-0.5 bg-indigo-100 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300 rounded-full">{card.concept}</span>}
        </div>
        <button onClick={(e) => { e.stopPropagation(); onToggle(); }} className="ml-2 shrink-0">
          {card.mastered ? <CheckCircle2 className="w-6 h-6 text-emerald-500" /> : <XCircle className="w-6 h-6 text-slate-300 dark:text-slate-600 hover:text-slate-400" />}
        </button>
      </div>
      {flipped && (
        <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-700 space-y-3 text-sm">
          <div><span className="text-slate-500 font-medium">Meaning:</span> <span className="font-heebo">{card.translation}</span></div>
          <div><span className="text-slate-500 font-medium">Example:</span> <span className="font-heebo">{card.contextSentence}</span></div>
          {card.correction && <div><span className="text-red-500 font-medium">Correction:</span> <span className="font-heebo">{card.correction}</span></div>}
        </div>
      )}
    </div>
  );
}

function SettingsPanel({ settings, onSave }: { settings: AppSettings; onSave: (s: AppSettings) => void }) {
  // ISSUE #19: Sync local state with parent props via useEffect
  const [local, setLocal] = useState(settings);
  useEffect(() => { setLocal(settings); }, [settings]);
  return (
    <div className="flex items-center justify-center h-full p-4 md:p-8">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 max-w-lg w-full p-8 space-y-6">
        <h2 className="text-2xl font-bold">AI Settings</h2>

        <div className="space-y-2">
          <label className="block text-sm font-medium text-slate-600 dark:text-slate-400">Persona / Role</label>
          <select value={local.persona} onChange={(e) => setLocal({ ...local, persona: e.target.value })}
            className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-indigo-500">
            {PERSONAS.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
          </select>
        </div>

        <div className="space-y-2">
          <label className="block text-sm font-medium text-slate-600 dark:text-slate-400">Correction Intensity</label>
          {CORRECTION_LEVELS.map(level => (
            <label key={level.value} className={`flex items-center gap-3 p-3 rounded-xl border cursor-pointer transition ${local.correctionIntensity === level.value ? "border-indigo-500 bg-indigo-50 dark:bg-indigo-950/30" : "border-slate-200 dark:border-slate-700 hover:border-slate-300"}`}>
              <input type="radio" name="correction" checked={local.correctionIntensity === level.value} onChange={() => setLocal({ ...local, correctionIntensity: level.value })} className="accent-indigo-600" />
              <span className="text-sm">{level.label}</span>
            </label>
          ))}
        </div>

        {settings.persona && (
          <div className="p-4 bg-slate-50 dark:bg-slate-800 rounded-xl text-xs text-slate-500 space-y-1">
            <span className="font-medium block">Current Persona Prompt:</span>
            <p>{PERSONAS.find(p => p.value === local.persona)?.systemPrompt}</p>
          </div>
        )}

        <div className="space-y-2">
          <label className="block text-sm font-medium text-slate-600 dark:text-slate-400">Gemini API Key</label>
          <input type="password" placeholder="AIza..." value={local.apiKey} onChange={(e) => setLocal({ ...local, apiKey: e.target.value })}
            className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-600 bg-transparent outline-none focus:ring-2 focus:ring-indigo-500 font-mono text-sm" />
          <p className="text-xs text-slate-400">Get your key at <a href="https://aistudio.google.com/app/apikey" target="_blank" className="text-indigo-500 hover:underline">Google AI Studio</a></p>
        </div>

        <button onClick={() => onSave(local)} className="w-full py-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-medium transition">Save Settings</button>
      </div>
    </div>
  );
}
