# Third-party software and ideas

What Dom uses when it runs. Each is downloaded from its own source by the installer; none is copied into this repository.

| Part | Licence | Used for |
|---|---|---|
| [Electron](https://www.electronjs.org) (with Chromium and Node.js) | MIT; the parts inside have their own, listed in `LICENSES.chromium.html` in its folder | the app itself |
| [GSAP](https://gsap.com) | [GreenSock's standard "no charge" licence](https://gsap.com/standard-license) (not open source) | the mascot's movements |
| [Vosk](https://alphacephei.com/vosk/) and its small English model | not stated in the installed package; Apache 2.0 according to its project page | hearing Dom's name, on the computer |
| [pypdf](https://github.com/py-pdf/pypdf) (Mac) | BSD | reading PDFs in `/batch` |
| [Node.js](https://nodejs.org) and [Python](https://github.com/astral-sh/python-build-standalone) (Mac) | MIT; PSF | building and running Dom |

The older chat app's libraries are in `electron/package.json`.

**The mascot** in `electron/mascot/claude` is a fan-made drawing after Anthropic's Claude mascot. Anthropic did not make or approve it. `electron/mascot/art.js` holds
Sprout, an original one that needs no such note.

# Third-party ideas

## Freefall (MIT)

Two ideas in Control screen come from [Freefall](https://github.com/walidboulanouar/freefall):
a small grammar of exact phrases that run with no model call ("scroll down", "next tab", "zoom in", "again"),
and a cheap "did the screen change?" check between looks. Dom's versions are separate, smaller implementations
(`electron/companion-instant.ts`, `thumbOf` and `thumbDiff` in `electron/companion-image.ts`) that fit Dom's own steps,
cards and privacy rules. Freefall's licence follows.

```
MIT License

Copyright (c) 2026 Freefall contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
