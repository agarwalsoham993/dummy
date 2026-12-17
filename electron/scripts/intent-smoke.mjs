// Control mode routing: which requests go to the screen and which are just answered. Run: node scripts/intent-smoke.mjs
await import("../mascot/intent.js");
const { isAction } = globalThis.Intent;
const cases = [
  ["what is the capital of france", false], ["why is the sky blue?", false], ["open spotify and play diljit", true],
  ["fill my name on the form", true], ["can you open gmail", true], ["https://x.com/a fill it", true], ["tell me about my notes", false],
  ["explain this error", false], ["play lofi", true], ["how do I open a file", false], ["hello", true],
  ["I think the weather is nice today and I want to talk about it", false], ["search for cats", true], ["what time is it", false],
  ["summarise my last chat", false], ["", false], ["click the blue button on the screen", true], ["next tab", true], ["zoom in", true], ["again", true], ["go back", true], ["a little more", true], ["is this page safe?", false], ["based on the notes in my screen i want the whole timetable as a markdown table please", true],
];
let bad = 0;
for (const [text, want] of cases) {
  const got = isAction(text);
  if (got !== want) { bad++; console.log(`  FAIL "${text}": ${got}, wanted ${want}`); }
}
console.log(bad ? `${bad} failed` : `all ok (${cases.length})`);
process.exit(bad ? 1 : 0);
