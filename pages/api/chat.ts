import type { NextApiRequest, NextApiResponse } from "next";

interface ChatRequest {
  message: string;
  conversationHistory?: Array<{
    role: "user" | "assistant";
    content: string;
  }>;
}

interface ChatResponse {
  message: string;
  timestamp: number;
  id: string;
}

interface ErrorResponse {
  error: string;
  code: number;
  message: string;
}

// Gemini API interfaces
interface GeminiMessage {
  role: "user" | "model";
  parts: Array<{ text: string }>;
}

interface GeminiRequest {
  contents: GeminiMessage[];
  systemInstruction?: {
    parts: Array<{ text: string }>;
  };
  generationConfig?: {
    temperature?: number;
    topK?: number;
    topP?: number;
    maxOutputTokens?: number;
  };
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<ChatResponse | ErrorResponse>,
) {
  // Only allow POST requests
  if (req.method !== "POST") {
    return res.status(405).json({
      error: "Method not allowed",
      code: 405,
      message: "Only POST requests are allowed",
    });
  }

  try {
    const { message, conversationHistory = [] }: ChatRequest = req.body;

    // Validate request
    if (
      !message ||
      typeof message !== "string" ||
      message.trim().length === 0
    ) {
      return res.status(400).json({
        error: "Invalid request",
        code: 400,
        message: "Message is required and must be a non-empty string",
      });
    }

    // Validate conversationHistory if provided
    if (!Array.isArray(conversationHistory)) {
      return res.status(400).json({
        error: "Invalid request",
        code: 400,
        message: "conversationHistory must be an array",
      });
    }
    for (const msg of conversationHistory) {
      if (
        !msg ||
        typeof msg.content !== "string" ||
        (msg.role !== "user" && msg.role !== "assistant")
      ) {
        return res.status(400).json({
          error: "Invalid request",
          code: 400,
          message: "Each conversationHistory entry must have a string content and role of 'user' or 'assistant'",
        });
      }
    }

    // Check for API key
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(500).json({
        error: "Configuration error",
        code: 500,
        message: "Gemini API key is not configured",
      });
    }

    // Convert conversation history to Gemini format
    const geminiMessages: GeminiMessage[] = [];

    // Add conversation history
    conversationHistory.forEach((msg) => {
      geminiMessages.push({
        role: msg.role === "user" ? "user" : "model",
        parts: [{ text: msg.content }],
      });
    });

    // Add current user message
    geminiMessages.push({
      role: "user",
      parts: [{ text: message }],
    });

    // Prepare Gemini API request
    const geminiRequest: GeminiRequest = {
      contents: geminiMessages,
      systemInstruction: {
        parts: [
          {
            text: `You are a helpful, friendly, and knowledgeable AI voice assistant. Follow these rules:

1. ALWAYS give complete, accurate, and detailed answers. Never cut off mid-sentence.
2. Answer ANY question the user asks — general knowledge, coding, math, science, history, current events, advice, creative writing, etc.
3. Use clear formatting: use **bold** for emphasis, bullet points with - for lists, and \`code\` for technical terms.
4. Keep responses conversational but informative. Aim for 2-4 paragraphs for detailed questions, 1-2 sentences for simple ones.
5. If the user greets you ("hi", "hello"), respond warmly and ask how you can help.
6. If you don't know something, say so honestly rather than making up information.
7. Use numbered lists (1. 2. 3.) for step-by-step instructions.
8. For code questions, wrap code in triple backticks with the language name.`,
          },
        ],
      },
      generationConfig: {
        temperature: 0.7,
        topK: 40,
        topP: 0.95,
        maxOutputTokens: 2048,
      },
    };

    // Models to try in order — start with the newest/cheapest, fall back if
    // a model's free-tier quota is exhausted (limit: 0).
    // As of July 2026, gemini-2.5-* models are unavailable to new users
    // and older models have free-tier quotas of 0.
    const MODELS = [
      "gemini-2.0-flash",
      "gemini-1.5-flash",
    ];

    let geminiResponse: Response | null = null;
    let lastErrorData: any = null;

    for (const model of MODELS) {
      const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

      geminiResponse = await fetch(geminiUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify(geminiRequest),
      });

      if (geminiResponse.ok) {
        break; // Success — use this response
      }

      // On 429 (quota exhausted) or 404 (model unavailable to new users),
      // try the next model
      if (
        geminiResponse.status === 429 ||
        geminiResponse.status === 404
      ) {
        lastErrorData = await geminiResponse.json().catch(() => ({}));
        console.warn(
          `Gemini model ${model} returned ${geminiResponse.status}, trying next model...`,
          lastErrorData.error?.message,
        );
        continue;
      }

      // Any other error — stop and report it
      break;
    }

    if (!geminiResponse) {
      return res.status(500).json({
        error: "No models available",
        code: 500,
        message: "All AI models are unavailable. Please try again later.",
      });
    }

    if (!geminiResponse.ok) {
      // If we already parsed the error body during model fallback, use it;
      // otherwise parse now.
      const errorData =
        lastErrorData || (await geminiResponse.json().catch(() => ({})));

      if (geminiResponse.status === 400) {
        return res.status(400).json({
          error: "Invalid request",
          code: 400,
          message: errorData.error?.message || "Invalid request to Gemini API",
        });
      }

      if (geminiResponse.status === 403) {
        console.error("Gemini 403 error:", JSON.stringify(errorData));
        return res.status(403).json({
          error: "Authentication error",
          code: 403,
          message:
            errorData.error?.message ||
            "Invalid API key or insufficient permissions",
        });
      }

      if (geminiResponse.status === 429) {
        console.error("Gemini 429 error:", JSON.stringify(errorData));
        return res.status(429).json({
          error: "Rate limit exceeded",
          code: 429,
          message:
            errorData.error?.message ||
            "Too many requests. Please try again later.",
        });
      }

      throw new Error(
        `Gemini API request failed: ${geminiResponse.status} ${geminiResponse.statusText}`,
      );
    }

    const geminiData = await geminiResponse.json();

    // Extract the assistant's message
    const assistantMessage =
      geminiData.candidates?.[0]?.content?.parts?.[0]?.text;

    if (!assistantMessage) {
      return res.status(500).json({
        error: "AI response error",
        code: 500,
        message: "No response received from AI service",
      });
    }

    // Return successful response
    const chatResponse: ChatResponse = {
      message: assistantMessage.trim(),
      timestamp: Date.now(),
      id: Math.random().toString(36).substring(2),
    };

    res.status(200).json(chatResponse);
  } catch (error: any) {
    console.error("Chat API error:", error);

    // Handle different types of errors
    if (
      error.message?.includes("quota") ||
      error.message?.includes("QUOTA_EXCEEDED")
    ) {
      return res.status(429).json({
        error: "Rate limit exceeded",
        code: 429,
        message: "API quota exceeded. Please try again later.",
      });
    }

    if (
      error.message?.includes("authentication") ||
      error.message?.includes("API_KEY_INVALID")
    ) {
      return res.status(401).json({
        error: "Authentication error",
        code: 401,
        message: "Invalid API key or authentication failed",
      });
    }

    if (
      error.message?.includes("rate limit") ||
      error.message?.includes("RATE_LIMIT_EXCEEDED")
    ) {
      return res.status(429).json({
        error: "Rate limit exceeded",
        code: 429,
        message: "Too many requests. Please try again later.",
      });
    }

    // Network/timeout errors
    if (
      error.code === "ECONNRESET" ||
      error.code === "ETIMEDOUT" ||
      error.message?.includes("fetch")
    ) {
      return res.status(503).json({
        error: "Service unavailable",
        code: 503,
        message: "Unable to connect to AI service. Please try again.",
      });
    }

    // Generic server error
    return res.status(500).json({
      error: "Internal server error",
      code: 500,
      message: "An unexpected error occurred. Please try again.",
    });
  }
}

// Rate limiting configuration
export const config = {
  api: {
    bodyParser: {
      sizeLimit: "1mb",
    },
  },
};
