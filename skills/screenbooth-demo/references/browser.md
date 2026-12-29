# Browser workflow

Use only a trusted, isolated test app with fixture data. Read its startup command and ensure the server itself cannot mutate live systems. Get permission for dependencies if needed. From the skill directory install the locked browser dependency once.

```sh
npm ci --prefix scripts --ignore-scripts --no-audit --no-fund
node scripts/node_modules/playwright/cli.js install chromium
```

Use a loopback URL such as http://127.0.0.1:3000/fixture. No credentials, query or hash. Chromium starts in a fresh context, with service workers and WebSockets blocked. The request handler allows same-origin GET and HEAD only. These controls cannot isolate an unsafe server. Use local fonts and data. If the real change depends on a live account, writes, external services or pop-ups, use an approved mock or reviewed stills. Never disable checks to manufacture a result.

Start from [flow.json](../assets/flow.json). Each step describes a **state before the action**. End on the proven outcome. Use selectors stable across the intended change. A working example in this checkout is [board.html](../assets/board.html).

- Give the flow a title. The default viewport is 1440 × 900 CSS pixels. Override with even width and height between 320 and 1920. Device scale is one.
- Provide a short caption and an array of visible `expect` checks at each step. Use a selector and exact trimmed `text`, input `value` or visible `count` (defaults to one). Match a changed value or specific result. Generic page presence is insufficient.
- Choose one action on every step except the last. Use `"click":"#mine"`, `"fill":{"selector":"#query","value":"Launch"}` or `"press":{"selector":"#query","value":"Enter"}`. Only clicks produce a scripted pointer cue. Input changes appear as transitions.
- For clicks, use `"focus":"#results"` to center the **following** result, or `"wide":true` to keep context. The runner derives coordinates from visible controls and uses the actual project click times. Omit both for automatic framing.
- Override `seconds` for pacing. The same duration and text limits as stills apply. Reduce animation in the test app and keep controls in frame. A failed step stops the browser run before writing screenshots. A failed export can leave private working files.

Run from the skill folder with your absolute flow path, test URL and output folder. Re-run from the same flow after a change. Review the result before sharing and keep source assets out of Git.

## Sharing

When the user requests credit, place this beside the video in the draft. The video itself stays unbranded.

```md
Made with [Screen Booth](https://screenbooth.app/developers?utm_source=github&utm_medium=referral&utm_campaign=developer).
```
