# Screen Booth over local MCP

Run the optional Model Context Protocol server on the same Mac as Screen Booth. A client can ask the local app for an editable project, inspect the timing, validate an edit and export a reviewed copy. The server uses standard input and output. It opens no network listener and offers no shell or upload tool.

## Install

On Apple silicon with macOS 15+, install Screen Booth 0.16 or later in Applications and use Node.js 22+. From a reviewed checkout of this repository, run the following in Terminal.

```sh
npm ci --prefix mcp --ignore-scripts --no-audit --no-fund
mkdir -p "$HOME/Movies/Screen Booth Agent"
command -v node
```

Use the full path to Node and absolute paths to the script and destination in your MCP client. This example uses the common JSON configuration shape. Replace each example path. In a client with separate command and argument fields, enter the same values directly.

```json
{
  "mcpServers": {
    "screenbooth": {
      "command": "/absolute/path/to/node",
      "args": [
        "/absolute/path/to/screenbooth-skills/mcp/server.mjs",
        "--out",
        "/absolute/path/to/Movies/Screen Booth Agent"
      ]
    }
  }
}
```

Start with the basic tools only. Ask the client to run screenbooth_doctor and screenbooth_sample. Check the reported paths locally. For an edit, ask it to trim a copy to the first eight seconds and deliver it. The original sample remains ten seconds.

| Tool | Input and result |
| --- | --- |
| screenbooth_doctor | Check Mac compatibility, version and optional capabilities. |
| screenbooth_sample | Render and verify the fictional walkthrough. Returns an opaque project handle and local paths. |
| screenbooth_inspect | Supply the project handle to get revision, duration, trim and source click times. |
| screenbooth_edit | Supply project, revision and edits. The default validates only. Set apply to true to save a new copy. |
| screenbooth_deliver | Render, verify and prepare a review page, contact sheet, MP4 and PR draft for the given project. |

The edit tool supports trim, cut, caption, trigger, focus and adaptive camera operations. Use the click time from inspection. Source focus coordinates are normalized from the top left. For example, use this edits array on the ten-second sample.

```json
[{"op":"trim","start":0,"end":8}]
```

## Choose optional capabilities

**Approved screenshots.** Add `"--inputs", "/absolute/path/to/approved-pngs"` to args. Use a dedicated folder containing only shareable fictional images. This enables screenbooth_walkthrough. Pass the title and steps from [steps.json](../skills/screenbooth-demo/assets/steps.json). The tool accepts plain PNG filenames only. It stages copies and checks the output. Up to 32 steps, 16 MiB per PNG, 64 MiB total and 60 seconds. Browser checks are part of the [skill](../skills/screenbooth-demo/references/browser.md).

**Experimental interactive capture.** Requires [Screen Booth 0.17.0 or later](https://screenbooth.app/updates#v0.17.0). Version 0.16 supports the screenshot workflow. Leave this disabled unless the installed app supports it, the Mac has macOS 15.2+ and the user explicitly requests a live take. On an isolated test desktop, add `"--allow-window"` to args. Check screenbooth_doctor before use. Call screenbooth_capture_window with seconds from 1 to 60. Select one approved window in the system picker and verify its name in the countdown. The capture is silent. No screen enumeration, whole display, camera or microphone tool is available.

Use screenbooth_capture_control with action status until recording. Send action mark with a short label at each important moment. Use stop to save or cancel to abandon. Poll status for saved and the project handle. A failed, interrupted or cancelled attempt may leave private working files for manual review. Close the client to cancel an active capture. Window support has synthetic coverage only. Verify live isolation on an approved test Mac before using it for external materials.

## Trust and verification

Use a private, non-synced output directory outside a repository. Each session creates a fresh folder and can operate only on project handles it issued. Handles expire when the server exits. Keep other processes from changing session files. The MCP client sees tool arguments, summaries and local paths. Check your provider's data settings before sending any private content. Review the whole movie before sharing.

Run `npm test --prefix mcp` for the offline SDK round trip, input validation and fake recorder checks. Set TEST_MAC to an existing private directory to exercise the installed app too. No test invokes live capture.
