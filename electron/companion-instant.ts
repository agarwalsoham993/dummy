// Instant commands: a few exact phrases ("scroll down", "next tab", "zoom in", "again") that Control screen runs
// at once: no screenshot, no model, no network, nothing sent anywhere. Anything longer or vaguer ("scroll down and
// click Submit") does not match and goes to the model as before.
// The idea (a small grammar matched before any model call) comes from Freefall (MIT, github.com/walidboulanouar/freefall);
// this is a smaller, separate implementation that fits Dom's steps and its card rules (see THIRD_PARTY.md).
import type { OS } from "./platform.js";

export type InstantStep =
  | { do: "scroll"; x: number; y: number; amount: number; instant: true }
  | { do: "chord"; keys: string[]; instant: true }
  | { do: "key"; name: string; instant: true };
export type LastScroll = { t: number; amount: number } | null; // amount: signed wheel steps, down > 0
export type Instant = { steps: InstantStep[]; scroll?: number }; // scroll: net wheel steps, to remember for "again"

export const REPEAT_WINDOW_MS = 15_000;
const STEP = 5; // wheel steps for a plain "scroll down" (Dom's own default)
const PAGE = 8; // one page is about this many wheel steps (3 lines each)
const MAX_STEPS_PER_MESSAGE = 15; // the helper does at most this many per scroll message
const MAX_TOTAL = 60;
const NUMBERS: Record<string, number> = { a: 1, one: 1, two: 2, three: 3, four: 4, five: 5 };

const scrollSteps = (total: number): InstantStep[] => {
  const out: InstantStep[] = [];
  let left = Math.max(-MAX_TOTAL, Math.min(MAX_TOTAL, Math.round(total)));
  while (left) {
    const n = Math.sign(left) * Math.min(MAX_STEPS_PER_MESSAGE, Math.abs(left));
    out.push({ do: "scroll", x: 500, y: 500, amount: n, instant: true });
    left -= n;
  }
  return out;
};
const chord = (...keys: string[]): InstantStep[] => [{ do: "chord", keys, instant: true }];

export function matchInstant(raw: string, os: OS, last: LastScroll = null, now = Date.now()): Instant | null {
  if (typeof raw !== "string" || raw.length > 80 || /[\r\n]/.test(raw)) return null;
  let s = raw.trim().toLowerCase().replace(/[’]/g, "'");
  s = s.replace(/^(?:(?:please|hey dom|dom|can you|could you)[,\s]+)+/, "").replace(/[\s,]+please$/, "").replace(/[\s.!]+$/, "").trim();
  if (!s) return null;
  const mod = os === "darwin" ? "cmd" : "ctrl";
  let m: RegExpMatchArray | null;

  if ((m = s.match(/^scroll (up|down)(?: (?:by )?(\d{1,2})(?: times| steps)?| (a (?:little )?bit|a little|a lot|more))?$/))) {
    const sign = m[1] === "down" ? 1 : -1;
    const n = m[2] ? Number(m[2]) : m[3] === "a lot" ? 12 : m[3] && m[3] !== "more" ? 2 : STEP;
    if (n < 1) return null;
    return { steps: scrollSteps(sign * n), scroll: sign * n };
  }
  if ((m = s.match(/^(?:(?:scroll|go|move) (up|down) (?:by )?(?:(half)(?: a| of a)? |(a|one|two|three|four|five|\d) (?:full )?)page|page (up|down))s?$/))) {
    const sign = (m[1] ?? m[4]) === "down" ? 1 : -1;
    const pages = m[4] ? 1 : m[2] ? 0.5 : (NUMBERS[m[3]!] ?? Number(m[3]));
    if (!(pages >= 0.5 && pages <= 5)) return null;
    return { steps: scrollSteps(sign * pages * PAGE), scroll: sign * pages * PAGE };
  }
  if (/^(?:scroll |go |jump )?(?:to )?the (top|beginning)(?: of the page)?$|^scroll to (?:the )?top$/.test(s)) return { steps: [{ do: "key", name: "Home", instant: true }] };
  if (/^(?:scroll |go |jump )?(?:to )?the bottom(?: of the page)?$|^scroll to (?:the )?bottom$/.test(s)) return { steps: [{ do: "key", name: "End", instant: true }] };
  if (/^(?:(?:go|switch) to )?(?:the )?next tab$/.test(s)) return { steps: chord("ctrl", "Tab") };
  if (/^(?:(?:go|switch) to )?(?:the )?(?:previous|prev) tab$/.test(s)) return { steps: chord("ctrl", "shift", "Tab") };
  if (/^zoom (in|out)$/.test(s)) return { steps: chord(mod, s.endsWith("in") ? "=" : "-") };
  if (/^(?:go )?back$/.test(s)) return { steps: os === "darwin" ? chord("cmd", "[") : chord("alt", "Left") };
  if (/^go forward$/.test(s)) return { steps: os === "darwin" ? chord("cmd", "]") : chord("alt", "Right") };
  if (/^(?:reload|refresh)(?: (?:the|this) page)?$/.test(s)) return { steps: chord(mod, "r") };
  if (/^(?:open )?(?:a )?new tab$/.test(s)) return { steps: chord(mod, "t") };
  if (/^(?:find|find on (?:this )?page|open the find bar)$/.test(s)) return { steps: chord(mod, "f") };
  if (/^undo(?: (?:that|it))?$/.test(s)) return { steps: chord(mod, "z") };
  // "again" only right after a scroll that ran here, and only for a short while
  if ((m = s.match(/^(?:(again|once more|one more time|keep going|keep scrolling|scroll more|more)|((?:a )?(?:little|tiny) (?:bit )?more))$/))) {
    if (!last || now - last.t < 0 || now - last.t > REPEAT_WINDOW_MS || !last.amount) return null;
    const n = m[2] ? Math.sign(last.amount) * Math.max(1, Math.round(Math.abs(last.amount) / 2)) : last.amount;
    return { steps: scrollSteps(n), scroll: n };
  }
  return null;
}

// ---- tests (npm run test:act) ----
export function selftest() {
  const ok = (c: boolean, msg: string) => { if (!c) throw new Error("instant selftest: " + msg); };
  const amount = (r: Instant | null) => r?.steps.reduce((a, s) => a + (s.do === "scroll" ? s.amount : 0), 0);
  ok(amount(matchInstant("scroll down", "linux")) === 5 && amount(matchInstant("Please scroll up 3 times.", "linux")) === -3, "scroll");
  ok(amount(matchInstant("scroll down a lot", "linux")) === 12 && amount(matchInstant("scroll up a bit", "linux")) === -2, "scroll words");
  ok(matchInstant("scroll down 40", "linux")!.steps.length === 3 && amount(matchInstant("scroll down 40", "linux")) === 40, "long scrolls are split for the helper");
  ok(matchInstant("scroll down 0", "linux") === null, "zero");
  ok(amount(matchInstant("scroll down a page", "linux")) === 8 && amount(matchInstant("go up half a page", "linux")) === -4 && amount(matchInstant("page down", "linux")) === 8, "pages");
  ok(matchInstant("scroll down 9 pages", "linux") === null, "too many pages go to the model");
  ok(JSON.stringify(matchInstant("next tab", "linux")!.steps[0]) === JSON.stringify({ do: "chord", keys: ["ctrl", "Tab"], instant: true }), "next tab");
  ok((matchInstant("previous tab", "linux")!.steps[0] as { keys: string[] }).keys.join("+") === "ctrl+shift+Tab", "previous tab");
  ok((matchInstant("zoom in", "darwin")!.steps[0] as { keys: string[] }).keys.join("+") === "cmd+=" && (matchInstant("zoom out", "linux")!.steps[0] as { keys: string[] }).keys.join("+") === "ctrl+-", "zoom per system");
  ok((matchInstant("go back", "linux")!.steps[0] as { keys: string[] }).keys.join("+") === "alt+Left" && (matchInstant("go back", "darwin")!.steps[0] as { keys: string[] }).keys.join("+") === "cmd+[", "back per system");
  ok((matchInstant("scroll to the top", "linux")!.steps[0] as { name: string }).name === "Home", "top");
  // sentences, tasks and anything with more words in it are the model's job
  for (const t of ["scroll down and click submit", "scroll down to the pricing section", "zoom in on the chart", "find the invoice for Anna", "open a new tab and search cats",
    "go back to the inbox", "undo my last email", "type hello", "click", "press ctrl+w", "scroll down 3 pages and stop", "again", "", "x".repeat(200), "scroll\ndown"]) ok(matchInstant(t, "linux") === null, "not instant: " + t.slice(0, 30));
  // "again" needs a scroll that ran a moment ago
  const last = { t: 1000, amount: -6 };
  ok(amount(matchInstant("again", "linux", last, 1000 + 5000)) === -6 && amount(matchInstant("a little more", "linux", last, 1000 + 5000)) === -3, "again, a little more");
  ok(matchInstant("again", "linux", last, 1000 + 20_000) === null && matchInstant("again", "linux", null, 5000) === null && matchInstant("again", "linux", last, 500) === null, "again expires and needs a scroll");
}
