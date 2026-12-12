/**
 * Transcript review for conversation mode.
 *
 * A recognised transcript is a draft, not a sent message. In conversation mode
 * the draft is placed in the input area, the user reads and edits it, and only
 * an explicit Send submits it. These helpers keep that gate in one place: no
 * caller can submit an empty, whitespace-only or in-flight draft.
 *
 * `autoSubmit` is the seam for a future optional hands-free conversation mode.
 * It is off everywhere today, so every voice transcript is reviewed.
 */

export interface TranscriptReview {
  /** The recognised text, already trimmed. */
  text: string;
}

/**
 * Whisper emits a small, known vocabulary of non-speech captions instead of
 * words when it hears nothing it can transcribe: `[Music]`, `[BLANK_AUDIO]`,
 * `[SPEAKING IN FOREIGN LANGUAGE]`, `[INAUDIBLE]`, `( laughing )`, `♪`.
 *
 * A transcript is treated as a caption only when the delimited spans are
 * captions and nothing else in the text is a letter or number. Brackets are
 * ordinary characters in speech, so `Ask [name] about it`, `Use the [SEND]
 * button` and `What is 2 (two) plus 2?` keep every word.
 */
const DELIMITED_SPAN = /\[[^\]]*\]|【[^】]*】|\([^)]*\)|（[^）]*）|\*[^*]*\*|♪+/g;

/** Caption bodies, already normalised: lowercase, words only, spaces collapsed. */
const CAPTION_BODIES: RegExp[] = [
  /^(?:the )?(?:background )?(?:music|bgm)$/,
  /^(?:applause|applauding|clapping|cheering|cheers)$/,
  /^(?:laughs?|laughing|laughter|chuckles?|chuckling|giggles?|giggling)$/,
  /^(?:sighs?|sighing|gasps?|gasping|groans?|coughs?|coughing|sneezes?|sniffs?|sniffing)$/,
  /^(?:clears? throat|throat clearing|breathing|breathes|breath|panting)$/,
  /^(?:silence|silent|quiet|no sound|no audio|no speech|blank audio|blank|static)$/,
  /^(?:white noise|noise|background noise|ambient noise|humming)$/,
  /^(?:inaudible|unintelligible|indistinct|unclear|mumbling|muffled|garbled)$/,
  /^(?:crosstalk|overlapping speech|multiple speakers|indistinct chatter)$/,
  /^(?:beep|beeping|bleep|click|clicking|knock|knocking|tap|tapping|rustling|shuffling)$/,
  /^(?:wind|rain|thunder)$/,
  /^(?:(?:speaking|speaks|spoken|talking|said|says) )?(?:in )?(?:a |the |some )?(?:foreign|other|different) language$/,
  /^(?:(?:speaking|speaks|spoken|talking) )?in [\p{L} ]+ language$/u,
];

/** `♪`, `♪ ♪ ♪`, `(♪)`: the music-note glyph is always a caption. */
const MUSIC_NOTES = /^[\p{So}\s♪♫♬]*[♪♫♬][♪♫♬♫\s]*$/u;

function normalizeCaptionBody(body: string): string {
  return body
    .toLowerCase()
    .replace(/[_\-–—./]+/g, " ")
    .replace(/[^\p{L}\p{N} ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** True when a delimited span, delimiters included, is a known non-speech caption. */
function isCaptionSpan(span: string): boolean {
  if (/^[♪♫♬\s]+$/u.test(span)) return true;
  const body = span.slice(1, -1);
  if (MUSIC_NOTES.test(body)) return true;
  const normalized = normalizeCaptionBody(body);
  if (!normalized) return false;
  return CAPTION_BODIES.some((pattern) => pattern.test(normalized));
}

/** True when the only content left after removing known captions is punctuation. */
export function isNonSpeechTranscript(text: string | null | undefined): boolean {
  const trimmed = (text ?? "").trim();
  if (!trimmed) return false;
  let sawCaption = false;
  const rest = trimmed.replace(DELIMITED_SPAN, (span) => {
    if (!isCaptionSpan(span)) return span;
    sawCaption = true;
    return " ";
  });
  return sawCaption && !/[\p{L}\p{N}]/u.test(rest);
}

/**
 * Drops a transcript that is nothing but known captions and otherwise returns
 * it unchanged. Caption-looking spans inside a sentence are ordinary speech —
 * `What does [Music] mean in a transcript?` keeps every character — so only a
 * whole-utterance caption (`[Music]`, `[BLANK_AUDIO]`, `♪ ♪`) is removed.
 */
export function stripNonSpeechCaptions(text: string): string {
  if (isNonSpeechTranscript(text)) return "";
  return text.trim();
}

/**
 * Null when there is nothing worth reviewing: silence, whitespace, no text, or
 * a Whisper caption such as `[Music]` that is not speech and must never reach
 * the draft or the LLM.
 */
export function transcriptReviewFrom(
  transcript: string | null | undefined,
): TranscriptReview | null {
  if (isNonSpeechTranscript(transcript)) return null;
  const text = stripNonSpeechCaptions(transcript ?? "");
  return text ? { text } : null;
}

export type VoiceTranscriptAction = "ignore" | "review" | "submit";

/**
 * What to do with a transcript arriving from speech recognition: drop it,
 * review it, or (only when a hands-free mode explicitly asks for it) submit.
 */
export function decideVoiceTranscriptAction(
  transcript: string | null | undefined,
  options: { autoSubmit?: boolean } = {},
): VoiceTranscriptAction {
  if (!transcriptReviewFrom(transcript)) return "ignore";
  return options.autoSubmit === true ? "submit" : "review";
}

export interface SubmitGateOptions {
  /** The user is looking at a transcript under review. */
  reviewing: boolean;
  /** A request is already running. */
  busy: boolean;
}

/** Whether Send may submit the draft as it currently stands. */
export function canSubmitTranscript(
  text: string | null | undefined,
  options: SubmitGateOptions,
): boolean {
  if (!options.reviewing || options.busy) return false;
  return (text ?? "").trim().length > 0;
}
