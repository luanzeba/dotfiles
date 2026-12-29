---
name: work-browser
description: The agent's browser. Browse, research, test, screenshot and record web pages in a headless Google Chrome that's signed in to work apps (Ground, Operate, GitLab, AMPECO, Linear, Microsoft 365 and Entra apps such as Forge). Use for any task that needs a browser - reading web pages, checking UI changes on local dev servers, testing like a user, screenshots, demo videos, console errors, WebMCP tools. It never takes focus, and each agent gets its own tabs.
---

# work-browser

`wb` drives a headless Google Chrome on this machine. It has its own profile, signed in to work apps, separate from the user's Chrome. Each Pi session only sees the tabs it opened (keyed by `PI_SESSION_ID`), so parallel agents don't collide. The browser starts on first use.

## The loop

```sh
wb open https://ground.config.localhost/chargers
wb snapshot                 # @1 button "Add charger", @2 input[text] "Search", …
wb click @1                 # or text=Add charger, or a CSS selector
wb type @2 "Mini Cube"      # replaces the field's text; --append adds to it
wb press Enter
wb wait "text=Saved"        # or a selector, or --url <part>
wb eval 'document.querySelectorAll("tr").length'
```

Refs (`@N`) change with every `wb snapshot`; take a new one after the page changes. Prefer `wb eval` for facts (text, counts, state) and screenshots for how things look.

## Evidence for the user

- `wb screenshot <file.png>`: the viewport; `--full` for the whole page, `--element <target>` for one element.
- `wb record start <file.mp4>`, the actions, then `wb record stop`. The video follows you into tabs your clicks open, and clicks show a red marker. Set the viewport first: the video keeps its starting size. `.webm` works too.
- Save them where the user asked (or next to the task's other artifacts) and give the paths.

## Debugging

- `wb console`: console messages and uncaught errors, including ones logged before you looked. `--clear` empties it.
- `wb webmcp` lists the page's WebMCP tools; `wb webmcp <tool> '<json>'` calls one.
- `wb devtools` prints how the user can open Chrome DevTools on your tab (network, performance, elements).
- `wb viewport <width> <height>` resizes only your tab's page, for layout checks. Chrome won't go narrower than 500 px.

## Signed out?

If a page lands on `login.microsoftonline.com`, a BETA/Kinde sign-in page, or an app's login form: on the Mac, run `wb pull devbox` and retry once, since the devbox may have just refreshed the sign-in. If it's still signed out, stop and tell the user. They sign in with `wb signin` on the Mac, which opens a tab for each sign-in agents need and then copies the sessions to the ssh hosts listed in `~/.config/work-browser/sync-hosts` there (the devbox). Never type credentials.

Ground's sign-in ends after a day unused, and AMPECO admin's after two hours. The devbox keeps them going: `wb keepalive` uses both, read-only, every 30 minutes there (`devbox/install` enables the job). The Mac takes them from it with `wb pull devbox` every 15 minutes. Neither `wb sync` nor `wb pull` copies Ground or AMPECO while it's signed out. `wb status` shows what the last keepalive found, and where.

## Rules

- Use `wb` for all browsing. Don't open URLs with `open`, and don't drive the user's own Chrome (port 9222) unless they ask you to troubleshoot it (web-browser skill).
- Don't run `wb stop` or `wb signin`: other agents share this browser.
- Never approve a sign-in with the browser's Microsoft session: don't enter device codes (`login.microsoft.com/device`, AWS SSO's device page) or accept consent prompts. Give the code or link to the user instead.
- Run `wb close --all` when your task is done. Links that open a new tab switch you to it; `wb tabs` and `wb tab <n>` move between your tabs.
