const $ = (id) => document.getElementById(id);
function show(s) {
  $("title").textContent = $("power").ariaLabel = s.name;
  document.title = s.name;
  $("power").setAttribute("aria-checked", String(s.on));
  $("power-label").textContent = s.on ? "On" : "Asleep: only the tray icon is running";
  $("state").textContent = s.text;
  $("autostart").checked = s.autostart;
  $("keys").textContent = s.shortcuts;
  $("chat").disabled = !s.on;
}
window.home.get().then(show);
window.home.onState(show);
$("power").addEventListener("click", () => window.home.power($("power").getAttribute("aria-checked") !== "true"));
$("autostart").addEventListener("change", (e) => window.home.autostart(e.target.checked));
for (const id of ["chat", "dashboard", "settings", "quit"]) $(id).addEventListener("click", () => window.home.go(id));
