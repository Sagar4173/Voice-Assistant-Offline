import type { NextApiRequest, NextApiResponse } from "next";

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  const apiKey = process.env.GEMINI_API_KEY;
  const hasKey = !!apiKey;
  const keyPrefix = apiKey ? apiKey.substring(0, 10) + "..." : "none";

  // Quick Gemini API key validation — sends a tiny request to check auth
  let geminiStatus = "not_tested";
  let geminiError: string | null = null;

  if (hasKey && req.query.test === "gemini") {
    try {
      const testUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${apiKey}`;
      const testResponse = await fetch(testUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: "Hi" }] }],
          generationConfig: { maxOutputTokens: 5 },
        }),
      });

      if (testResponse.ok) {
        geminiStatus = "ok";
      } else {
        const errData = await testResponse.json().catch(() => ({}));
        geminiStatus = `error_${testResponse.status}`;
        geminiError =
          errData.error?.message || testResponse.statusText || "Unknown error";
      }
    } catch (error: any) {
      geminiStatus = "network_error";
      geminiError = error.message;
    }
  }

  res.status(200).json({
    status: "ok",
    timestamp: Date.now(),
    version: "1.0.0",
    gemini: {
      hasKey,
      keyPrefix,
      status: geminiStatus,
      error: geminiError,
    },
  });
}
