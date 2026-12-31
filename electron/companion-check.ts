// "check yourself": does everything Dom needs work on this computer, and what to do about what does not. Local only: no question
// is sent to a provider, no permission is asked for, and nothing but this answer comes out of it.
export type Line = { ok: boolean | null; what: string; fix?: string }; // null: off, or not needed: said, but not a problem

export const isCheck = (raw: string) => /^(?:\/check|(?:check|test) yourself|self[- ]?(?:check|test)|(?:is|are) (?:everything|you) (?:working|ok|okay)|does everything work)[?.! ]*$/i.test(raw.trim());

/** Problems first, each with its fix; then what works, on one line. */
export function sayCheck(lines: Line[]): string {
  const bad = lines.filter((l) => l.ok === false), off = lines.filter((l) => l.ok === null), good = lines.filter((l) => l.ok);
  return [
    bad.length ? `### ${bad.length} thing${bad.length === 1 ? " needs" : "s need"} attention\n` + bad.map((l) => `- **${l.what}**${l.fix ? ": " + l.fix : ""}`).join("\n") : "### Everything Dom needs works here",
    off.length ? "**Off or not set up (fine if you don't use it)**\n" + off.map((l) => `- ${l.what}${l.fix ? ": " + l.fix : ""}`).join("\n") : "",
    good.length ? "**Working:** " + good.map((l) => l.what).join(", ") + "." : "",
  ].filter(Boolean).join("\n\n");
}
