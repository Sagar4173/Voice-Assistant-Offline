export interface StreamCallbacks {
  onToken: (text: string) => void;
  onDone: (fullText: string) => void;
  onError: (error: Error) => void;
}

export async function sendStreamingMessage(
  message: string,
  history: Array<{ role: string; content: string }>,
  callbacks: StreamCallbacks,
  signal: AbortSignal,
): Promise<void> {
  const { onToken, onDone, onError } = callbacks;

  try {
    const res = await fetch("/api/chat-stream", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message, conversationHistory: history }),
      signal,
    });

    if (!res.ok) {
      const errBody = await res.json().catch(() => ({ error: "Failed to get response" }));
      onError(new Error(errBody.error || `Request failed: ${res.status}`));
      return;
    }

    const reader = res.body?.getReader();
    if (!reader) { onError(new Error("No response body")); return; }

    const decoder = new TextDecoder();
    let buffer = "";
    let fullText = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";

      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;
        try {
          const data = JSON.parse(line.slice(6));
          if (data.done) { onDone(fullText); return; }
          if (data.text) { fullText += data.text; onToken(data.text); }
        } catch { /* skip malformed */ }
      }
    }
    onDone(fullText);
  } catch (err) {
    onError(err as Error);
  }
}
