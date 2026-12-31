# Security

## Reporting a problem

Please don't put the details of a security problem in a public issue. Use **Security > Report a vulnerability** on this repository if the button is there. If it is not, open an issue that only says you found a security problem, and you will be asked for the details privately.

This is a small project kept up in spare time. There is no guaranteed response time.

## Which version gets fixes

Only the newest one. Dom never updates itself: run the install line again to get fixes, including those of Electron, the browser engine Dom is built on.

## What to know

- Of all the npm packages here Dom itself loads two, Electron and gsap; the installer removes the others after building. With Python it can load two more: Vosk (hearing its name) and pypdf (PDFs, on a Mac).
- The older chat app in this repository (`npm run dev`) uses more. Its browser agent, `@browser_use/pi`, depends on packages with known security problems that have no fix yet (see them with `npm audit`). Dom never loads it and its installer does not leave it on your computer.
- Dom's design for permissions, sandboxes and secrets, with its limits: [COMPANION.md](COMPANION.md#permissions-what-asks-and-why). What is sent where: [PRIVACY.md](PRIVACY.md).
- The app is not signed by Apple or Microsoft (that needs a paid developer account). The installer builds it on your own computer and signs it there.
