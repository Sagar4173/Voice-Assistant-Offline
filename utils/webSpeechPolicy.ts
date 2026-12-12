/**
 * Web Speech fallback policy.
 *
 * Local Whisper is the default and only speech path. The browser's speech
 * service is used only when the user has explicitly enabled it in Settings,
 * the browser supports it, and the app is online — offline use must never
 * reach it.
 */
export interface WebSpeechFallbackInput {
  enabled: boolean | null | undefined;
  online: boolean;
  supported: boolean;
}

export function webSpeechFallbackAllowed({
  enabled,
  online,
  supported,
}: WebSpeechFallbackInput): boolean {
  return enabled === true && online === true && supported === true;
}
