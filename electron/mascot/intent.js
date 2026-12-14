// Does a request ask the computer to DO something (open, click, type, fill, play...) or is it a question to answer?
// In Control mode only the first goes to the screen; a question is just answered (no screenshot, no plan, no card).
// Loaded by the page and by the tests (node require), so it has no browser dependency.
(function (root) {
  const DO = /^\s*(?:please\s+|can you\s+|could you\s+|dom[, ]+)*(open|launch|start|click|press|tap|type|enter|fill|scroll|go to|goto|navigate|search|find|play|pause|resume|stop|close|select|choose|pick|log ?in|sign ?in|send|write|reply|compose|draft|post|buy|order|book|download|upload|save|delete|mute|unmute|turn|switch|set|toggle|check out|visit|watch|listen|show me|take me)\b/i;
  const QUESTION = /^\s*(?:please\s+|dom[, ]+)*(what|why|how|who|when|where|which|is|are|am|do|does|did|was|were|will|would|should|explain|tell me|describe|summari[sz]e|define|translate|remind)\b/i;
  const URL = /https?:\/\/\S+/i;
  const ON_SCREEN = /\b(on (the |my )?(screen|page|form|site|website|browser)|this (form|page|window|field)|(my|the) screen|screenshot)\b/i;
  function isAction(text) {
    const t = String(text || "").trim();
    if (!t) return false;
    if (URL.test(t)) return true; // a web address always goes to Dom's browser
    if (QUESTION.test(t) && !DO.test(t)) return false;
    if (ON_SCREEN.test(t)) return true; // "on the screen", "this form"
    if (DO.test(t)) return true;
    return !/\?\s*$/.test(t) && t.split(/\s+/).length <= 8; // a short imperative with no verb we know: try it; a long statement is chat
  }
  const api = { isAction };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Intent = api;
})(typeof window !== "undefined" ? window : globalThis);
