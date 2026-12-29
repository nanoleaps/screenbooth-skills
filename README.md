# Screen Booth for coding agents

Turn a working feature into a short video you can edit. The **screenbooth-demo** skill helps Codex, Claude Code and Cursor check a local app, take screenshots and turn them into a captioned MP4 with scripted cursor motion. You get an editable Mac project, a review page, a contact sheet and a pull request draft.

![Fictional launch board showing the two tasks assigned to Alex](skills/screenbooth-demo/assets/mine.png)

## Try it

1. [Get Screen Booth for Mac](https://screenbooth.app/?utm_source=github&utm_medium=referral&utm_campaign=developer) and put it in Applications. Use version 0.16 or later, Apple silicon, macOS 15+ and Node.js 22+. Free exports up to 60 seconds per video at up to 1080p.
2. Review the [instructions](skills/screenbooth-demo/SKILL.md) and [runner](skills/screenbooth-demo/scripts). In your project, run the installer and choose your agent.

```sh
npx skills add nanoleaps/screenbooth-skills --skill screenbooth-demo
```

3. Start a new agent session. Ask for a sample.

> Use screenbooth-demo to make the ten-second fictional task board sample. Check the result and show me the local preview and editable project.

4. In a project with a working local test app, try your own change.

> Use screenbooth-demo to show my latest UI change in a short PR video. Verify the starting state and the result with fictional data, then give me the editable project, MP4 and review page. Keep everything local.

The runner does not post or upload. Review the full movie before sharing. The skill does not collect usage data. Your installer, agent and model provider have their own data settings. Check what your agent can send before sharing frames. Credit is optional. [Browser setup, flow format and credit line](skills/screenbooth-demo/references/browser.md).

## Run it directly

From a clone on a supported Mac, try the bundled stills with no npm install or screen recording permission.

```sh
cd skills/screenbooth-demo
node scripts/demo.mjs doctor
node scripts/demo.mjs sample --out "$HOME/Movies"
```

For your own screenshots, put [a manifest](skills/screenbooth-demo/assets/steps.json) beside approved PNGs. Run `node scripts/demo.mjs stills /absolute/path/steps.json --out "$HOME/Movies"`. Each run creates a new private folder in an existing directory. The screenshot workflow accepts at most 60 seconds, including on Pro.

## Connect an MCP client

The optional [local stdio server](mcp/README.md) exposes a small set of Screen Booth tools. It supports the sample, approved screenshots, revision-checked edits and verified delivery. It requires a separate setup. You can use the skill on its own.

## Request a recipe

[Ask for a fictional walkthrough example](https://github.com/nanoleaps/screenbooth-skills/issues/new?template=recipe.yml) using the public form. Keep all project files, links and personal details out of the request. Automated tools read the selections for human review. Close the issue to withdraw.

## Verify a checkout

Run `node --test test/*.test.mjs` at the repository root. For the browser tests, install [the locked dependencies](skills/screenbooth-demo/references/browser.md) first and set `TEST_BROWSER=1`. Set `TEST_MAC` to a private empty directory to run the signed app integration test too. It exercises the fictional board, checks the exported video, repeats the workflow and deliberately breaks a filter.

[MIT](LICENSE) covers this skill and its examples. The separate [Screen Booth Mac app](https://screenbooth.app/terms-and-conditions) has its own terms.
