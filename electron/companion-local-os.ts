// The local actions on macOS and Windows (Linux keeps its own in companion-local.ts). Every command is a fixed program
// with a fixed script: the only values put in are numbers. `run` is injected so a test can see exactly what would run.
import { statfsSync } from "node:fs";
import { homedir, networkInterfaces } from "node:os";
import type { Local } from "./companion-local.js";
import type { OS } from "./platform.js";

export type Run = (cmd: string, args: string[]) => Promise<string>;
export type Opts = { clipboard?: () => string | Promise<string>; run?: Run; open?: (target: string) => Promise<unknown>;
  remind?: (seconds: number, note: string) => void };

const osa = (run: Run, script: string) => run("osascript", ["-e", script]);
const MAC_PLAYERS = ["Spotify", "Music"]; // fixed names: nothing the user said ever reaches a script
const MAC_VERB = { Play: "play", Pause: "pause", PlayPause: "playpause", Next: "next track", Previous: "previous track", Stop: "pause" } as const;

// Windows has no command for "press the play key", so a media key is sent the way a keyboard would: user32 keybd_event.
const KEYS = { PlayPause: 0xb3, Play: 0xb3, Pause: 0xb3, Stop: 0xb2, Next: 0xb0, Previous: 0xb1, mute: 0xad, down: 0xae, up: 0xaf } as const;
export const winKeys = (presses: number[]) =>
  "Add-Type -MemberDefinition '[DllImport(\"user32.dll\")] public static extern void keybd_event(byte b, byte s, uint f, UIntPtr e);' -Name K -Namespace W; " +
  presses.map((k) => `[W.K]::keybd_event(${k},0,0,[UIntPtr]::Zero); [W.K]::keybd_event(${k},0,2,[UIntPtr]::Zero)`).join("; ");
const ps = (run: Run, script: string) => run("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script]);

const MINS = (s: number) => (s >= 3600 ? `${Math.round(s / 360) / 10} h` : s >= 60 ? `${Math.round(s / 6) / 10} min` : `${s} s`);

export async function runOther(os: OS, a: Local, o: Opts): Promise<{ say: string; ai?: string } | undefined> {
  const run = o.run!;
  const mac = os === "darwin";
  switch (a.kind) {
    case "media": {
      if (!mac) {
        if (a.op === "Now") return { say: "Windows does not tell me what is playing, but I can pause, play and skip." };
        await ps(run, winKeys([KEYS[a.op]]));
        return { say: a.op === "Next" ? "Next track." : a.op === "Previous" ? "Previous track." : "Toggled play/pause (Windows has one key for both, so tell me if it went the wrong way)." };
      }
      let app = "";
      for (const p of MAC_PLAYERS) { // the first one that is running
        if ((await osa(run, `tell application "System Events" to (name of processes) contains "${p}"`).catch(() => "")).trim() === "true") { app = p; break; }
      }
      if (!app) return { say: "No music player I can control is open (Spotify or Music)." };
      if (a.op === "Now") {
        const out = (await osa(run, `tell application "${app}" to (name of current track) & " | " & (artist of current track)`).catch(() => "")).trim();
        const [title, artist] = out.split(" | ");
        return { say: title ? `${title}${artist ? " by " + artist : ""} (${app}).` : `${app} is open but nothing is playing.` };
      }
      await osa(run, `tell application "${app}" to ${MAC_VERB[a.op]}`);
      return { say: { Play: "Playing", Pause: "Paused", PlayPause: "Toggled", Next: "Next track", Previous: "Previous track", Stop: "Stopped" }[a.op] + ` (${app}).` };
    }
    case "volume": {
      if (mac) {
        const level = async () => Number((await osa(run, "output volume of (get volume settings)")).trim()) || 0;
        if (a.op === "set") await osa(run, `set volume output volume ${a.pct}`);
        else if (a.op === "up" || a.op === "down") await osa(run, `set volume output volume ${Math.max(0, Math.min(100, (await level()) + (a.op === "up" ? 10 : -10)))}`);
        else await osa(run, `set volume output muted ${a.op === "mute"}`);
        const muted = (await osa(run, "output muted of (get volume settings)").catch(() => "")).trim() === "true";
        return { say: muted ? "Muted." : `Volume ${await level()}%.` };
      }
      // each key press is 2%: a set goes to zero first, then up
      if (a.op === "set") await ps(run, winKeys([...Array(50).fill(KEYS.down), ...Array(Math.round(a.pct! / 2)).fill(KEYS.up)]));
      else if (a.op === "up" || a.op === "down") await ps(run, winKeys(Array(5).fill(KEYS[a.op])));
      else await ps(run, winKeys([KEYS.mute])); // the key toggles: Windows has no separate mute and unmute key
      return { say: a.op === "set" ? `Volume about ${a.pct}%.` : a.op === "mute" || a.op === "unmute" ? "Toggled mute." : "Done." };
    }
    case "theme":
      if (mac) await osa(run, `tell application "System Events" to tell appearance preferences to set dark mode to ${a.dark}`);
      else {
        const v = a.dark ? 0 : 1;
        await ps(run, `$k='HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize'; Set-ItemProperty -Path $k -Name AppsUseLightTheme -Value ${v}; Set-ItemProperty -Path $k -Name SystemUsesLightTheme -Value ${v}`);
      }
      return { say: a.dark ? "Dark mode is on." : "Light mode is on." };
    case "timer":
      // shortcut: lives in Clawd's own memory, so it needs Clawd to stay running (it starts at login) and is lost on quit; upgrade to a saved list if that bites
      if (!o.remind) return { say: "I cannot set reminders here." };
      o.remind(a.seconds, a.note);
      return { say: `I'll tell you in ${MINS(a.seconds)}: ${a.note}` };
    case "open":
      await o.open!(a.target);
      return { say: `Opened ${a.label}.` };
    case "status": {
      if (a.what === "battery") {
        if (mac) {
          const m = /(\d+)%; (\w[\w ]*?);/.exec(await run("pmset", ["-g", "batt"]).catch(() => ""));
          return { say: m ? `Battery ${m[1]}%, ${m[2]!.toLowerCase()}.` : "No battery found." };
        }
        const out = (await ps(run, "$b=Get-CimInstance Win32_Battery | Select-Object -First 1; if ($b) { \"$($b.EstimatedChargeRemaining) $($b.BatteryStatus)\" }").catch(() => "")).trim();
        const [pct, st] = out.split(" ");
        return { say: pct ? `Battery ${pct}%, ${st === "1" ? "discharging" : "plugged in"}.` : "No battery found." };
      }
      if (a.what === "disk") {
        const s = statfsSync(homedir()), gb = (n: number) => (n / 1e9).toFixed(1);
        return { say: `${gb(s.bavail * s.bsize)} GB free of ${gb(s.blocks * s.bsize)} GB.` };
      }
      const up = Object.entries(networkInterfaces()).filter(([, l]) => l?.some((i) => !i.internal && i.family === "IPv4")).map(([n]) => n);
      return { say: up.length ? `Connected: ${up.join(", ")}.` : "Not connected to a network." };
    }
    default:
      return undefined;
  }
}
