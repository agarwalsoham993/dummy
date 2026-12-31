# Dom and your privacy

Short version: Dom has no account, no server of its own and no tracking. What you ask goes to the AI provider **you** choose, with your own key. Everything else stays on your computer.

## What leaves your computer, and when

| When you... | This is sent | To |
|---|---|---|
| ask a question | the question and the last turns of the chat, with the personal details from your details file replaced by placeholders | the provider that answers |
| have a long chat and a Gemini key | the older turns, to be shortened into a summary, details replaced | Google (Gemini) |
| ask about yourself, with **Use my notes** on | the matching paragraphs of your notes, details replaced | the provider that answers |
| click the screenshot button, or approve Control screen | a picture of your screen, **as it is** | the provider that answers |
| ask Dom to fill in a web page | the page's title and the names of its fields and buttons, details replaced | the provider that answers |
| approve what it fills in | **your real details**, typed into that page | that website |
| send **Feedback** in words, or a thumbs-down | your note, the last turns, recent event lines and the settings without keys; details replaced | Gemini if you have a key, else the provider that answers |
| speak a request | the recording, **as it is** | Google (Gemini) |
| run `/batch` on a folder you pick | up to 24,000 characters of each file, details replaced | the provider that answers |
| type `watch https://...` | an ordinary visit to that page every 15 minutes, without your sign-in | that site |
| type `check for updates` or `update yourself` | the version you have, to ask what is newer; nothing about you | GitHub |
| install or update | downloads | GitHub, npm, and on a Mac nodejs.org; pypi.org and alphacephei.com for the speech recogniser |

Free AI tiers may use what you send to improve their products. Read your provider's terms. With only **Ollama** switched on, typed questions never leave the computer; spoken ones still go to Google to be turned into text.

## What never leaves

Your details file as a file (single details go only where the table says), your saved keys (each goes only to its own provider), the chat history as a whole (a question takes only the last turns with it, see above), your deadlines, flashcards and usage counts, the listening for Dom's name, and every search for your files, by name or by content. Files under a folder called `Confidential` are never opened, listed or offered.

## Where it is kept, and how to delete it

In your home folder; keys are encrypted with the system's keyring or Keychain. Old chats are deleted after 30 days unless you change it. **Settings > Chats and data** deletes chats and caches, and `install.sh --purge` removes everything Dom ever saved. The exact files are listed in [COMPANION.md](COMPANION.md#data-cache-and-logs).

## Who can make Dom act

Only you, with a key press or a click. A voice, a web page or an AI answer can never start an action by itself. Turning on Control screen always asks, and so does every click on your screen.

The limits of all this are listed openly in [COMPANION.md](COMPANION.md#limits).
