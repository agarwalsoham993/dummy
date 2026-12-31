// What Dom can do, in one place: the "/" menu under the chat box and the answer to "help" both come from this list.
// Loaded by the page and by the tests, so it has no browser dependency. An entry is [what you type, what it does];
// "…" in the first part means: finish the sentence yourself (it is put in the box, not sent).
(function (root) {
  const GROUPS = [
    ["Your day", [["today", "what is due, cards to review, where you were"], ["… due friday 5pm", "remember a deadline and remind you"], ["what's due", "all deadlines"], ["done with …", "tick one off"], ["my week", "focus, cards, what slipped, what comes"], ["import my calendar", "deadlines from an .ics file in Downloads (Moodle)"], ["export my deadlines", "a calendar file for your phone"], ["focus 25", "work together, notifications quiet"]]],
    ["Learn", [["quiz me", "review the flashcards that are due"], ["make cards from that", "turn the last answer into flashcards"], ["card: … = …", "write one yourself"], ["/batch", "summaries, flashcards or deadlines from a whole folder"]]],
    ["Files", [["find the pdf about …", "by name and date, on this computer"], ["find the document that mentions …", "searches inside, with the computer's own index"], ["find my latest screenshot", "the same, for pictures"], ["tidy my downloads", "sort them into folders; shows it first, can be undone"], ["undo tidy", "put them back"]]],
    ["Watch for me", [["tell me when … finishes", "a program that is running"], ["tell me when my download is done", "a download"], ["watch https://… for …", "a word on a web page"], ["what are you watching", "the list"]]],
    ["Quick", [["remind me in 20 minutes to …", "a reminder"], ["volume 30", "or louder, mute"], ["pause", "or play, next, what's playing"], ["dark mode", "or light mode"], ["summarize my clipboard", "or explain, translate, proofread"]]],
    ["Dom's own pages", [["/day", "deadlines, focus, decks"], ["/dashboard", "usage and providers"], ["/chats", "past chats"], ["/storage", "what takes space"], ["/settings", "settings"], ["/check", "is everything working here?"], ["check for updates", "asks GitHub, only when you type it"], ["update yourself", "installs the newest Dom"]]],
  ];
  const ALL = GROUPS.flatMap(([, items]) => items);
  /** The entries that fit what follows the slash: every word must start a word of the entry. */
  function match(typed) {
    const m = /^\/([^\n]{0,40})$/.exec(typed);
    if (!m) return [];
    const words = m[1].toLowerCase().split(/\s+/).filter(Boolean);
    return ALL.filter(([cmd, what]) => { const have = (cmd + " " + what).toLowerCase().split(/[^\p{L}\p{N}']+/u); return words.every((w) => have.some((h) => h.startsWith(w))); }).slice(0, 7);
  }
  const isHelp = (t) => /^(?:\/?help|\/\?|what can you do|what can i (?:ask|say|type)|(?:show )?(?:me )?(?:your |all )?commands)[?.! ]*$/i.test(t.trim());
  const help = () => GROUPS.map(([name, items]) => `**${name}**\n` + items.map(([c, w]) => `- \`${c}\`: ${w}`).join("\n")).join("\n\n") + "\n\nType `/` for this as a menu. Anything else is a question for the AI.";
  const api = { GROUPS, ALL, match, isHelp, help };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.Menu = api;
})(typeof window !== "undefined" ? window : globalThis);
