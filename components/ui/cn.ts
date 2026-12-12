export type ClassValue = string | false | null | undefined;

/** Tiny class joiner — no dependency needed for what this system uses. */
export function cn(...values: ClassValue[]): string {
  return values.filter(Boolean).join(" ");
}
