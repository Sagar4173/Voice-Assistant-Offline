import type { NextApiRequest, NextApiResponse } from "next";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") return res.status(405).end();

  const { message, conversationHistory = [] } = req.body;
  if (!message || typeof message !== "string" || !message.trim()) {
    return res.status(400).json({ error: "Message required" });
  }
  if (!Array.isArray(conversationHistory)) {
    return res.status(400).json({ error: "conversationHistory must be an array" });
  }
  for (const msg of conversationHistory) {
    if (!msg || typeof msg.content !== "string" || (msg.role !== "user" && msg.role !== "assistant")) {
      return res.status(400).json({ error: "Invalid conversationHistory entry" });
    }
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return res.status(500).json({ error: "API key not configured" });

  const geminiMessages = [];
  for (const msg of conversationHistory) {
    geminiMessages.push({ role: msg.role === "user" ? "user" : "model", parts: [{ text: msg.content }] });
  }
  geminiMessages.push({ role: "user", parts: [{ text: message }] });

  const MODELS = ["gemini-3.5-flash", "gemini-3-flash-preview"];

  const body = JSON.stringify({
    contents: geminiMessages,
    systemInstruction: {
      parts: [{ text: `You are a helpful, friendly, and knowledgeable AI voice assistant. Follow these rules:

1. ALWAYS give complete, accurate, and detailed answers. Never cut off mid-sentence.
2. Answer ANY question the user asks — general knowledge, coding, math, science, history, current events, advice, creative writing, etc.
3. Use clear formatting: use **bold** for emphasis, bullet points with - for lists, and \`code\` for technical terms.
4. Keep responses conversational but informative. Aim for 2-4 paragraphs for detailed questions, 1-2 sentences for simple ones.
5. If the user greets you ("hi", "hello"), respond warmly and ask how you can help.
6. If you don't know something, say so honestly rather than making up information.
7. Use numbered lists (1. 2. 3.) for step-by-step instructions.
8. For code questions, wrap code in triple backticks with the language name.` },
      ],
    },
    generationConfig: { temperature: 0.7, topK: 40, topP: 0.95, maxOutputTokens: 2048 },
  });

  let geminiRes: Response | null = null;
  for (const model of MODELS) {
    geminiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body,
      },
    );
    if (geminiRes.ok) break;
    if (geminiRes.status === 429 || geminiRes.status === 404) continue;
    break;
  }

  if (!geminiRes || !geminiRes.ok) {
    return res.status(503).json({ error: "AI service unavailable" });
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");

  const reader = geminiRes.body?.getReader();
  if (!reader) { res.end(); return; }

  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";

      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;
        const data = line.slice(6).trim();
        if (!data || data === "[DONE]") continue;

        try {
          const parsed = JSON.parse(data);
          const text = parsed.candidates?.[0]?.content?.parts?.[0]?.text || "";
          if (text) {
            res.write(`data: ${JSON.stringify({ text })}\n\n`);
          }
        } catch { /* skip malformed */ }
      }
    }
  } catch (err) {
    console.error("SSE stream error:", err);
  }

  res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
  res.end();
}

export const config = { api: { bodyParser: { sizeLimit: "1mb" } } };
