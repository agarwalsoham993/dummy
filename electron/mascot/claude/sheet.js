"use strict";
const states = ["idle", "listen", "think", "talk", "sad", "sleep"];
const moves = ["blink", "hop", "look-around", "sway", "celebrate", "annoyed"];
const statesEl = document.getElementById("states");
for (const state of states) {
  const card = document.createElement("article");
  card.className = "state-card";
  const art = document.createElement("span");
  art.className = "mascot";
  Mascot.mount(art);
  Mascot.set(art, state);
  const label = document.createElement("strong");
  label.textContent = state;
  card.append(art, label);
  statesEl.append(card);
}
const preview = document.getElementById("preview");
Mascot.mount(preview);
const movesEl = document.getElementById("moves");
for (const move of moves) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = move;
  button.addEventListener("click", () => {
    Mascot.set(preview, "idle");
    Mascot.play(preview, move, 1400);
  });
  movesEl.append(button);
}
for (const card of statesEl.children) {
  card.addEventListener("click", () => {
    const next = card.querySelector("strong").textContent;
    Mascot.set(preview, next);
  });
}
