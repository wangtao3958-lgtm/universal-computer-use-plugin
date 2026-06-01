# Universal Computer Use Plugin

Universal Computer Use Plugin is an open-source MCP-based desktop automation project. Its goal is to let AI assistants such as WorkBuddy, OpenClaw, Codex-style agents, Claude Code, Cursor, Cline, and other MCP clients operate local computers through a standardized, auditable, and safety-first interface.

This repository is intentionally positioned as a plugin/runtime layer, not as a WorkBuddy-only feature.

## Current Status

This project is at an early macOS prototype stage.

- macOS MCP server: available as proof-of-concept.
- macOS native helper: available as proof-of-concept using Accessibility, CoreGraphics, and keyboard/mouse events.
- App resolution: available as a v0.2 prototype with a three-name model.
- Visual confirmation: design and spike work exists, but production-quality coordinate grounding is not finished.
- Windows helper: planned, not implemented.
- Public end-user release: not ready.

## Core Principle

Every GUI operation must run through a closed loop:

```text
Observe -> Decide -> Act -> Visual Confirm
```

Tool return values such as `ok: true`, `clicked: true`, or `typed: true` only mean the action was sent. They do not prove that the user-level task succeeded. Success must be confirmed through screenshots, window titles, UI state, target text, or other observable evidence.

## Architecture

```text
AI Assistant / Agent
  -> Computer Use Skill
  -> MCP Server
  -> Native Helper
  -> OS Accessibility / UI Automation / Input APIs
  -> Screenshot + AX/UI Tree + Visual Confirmation
```

Target runtime modules:

- `mcp-server/`: TypeScript MCP server and tool schemas.
- `native/macos-helper/`: macOS helper prototype.
- `skills/computer-use/`: agent operating rules.
- `app-index/`: app alias examples and app-resolution data schema.
- `docs/`: product direction, gap analysis, roadmap, and alpha planning.

## MCP Tools

The current macOS prototype includes:

- `list_apps`
- `get_app_state`
- `click`
- `set_value`
- `type_text`
- `press_key`
- `scroll`
- `paste_text`
- `check_permissions`
- `resolve_app`
- `open_app`
- `refresh_app_index`
- `learn_app_alias`

## Why This Exists

Existing computer-use systems are powerful but still have practical gaps:

- pure screenshot control is unstable without coordinate grounding;
- pure accessibility-tree control fails in apps with incomplete AX/UI trees;
- web automation and desktop automation need different execution paths;
- user trust requires visible pointer feedback, previews, confirmations, and audit logs;
- cross-platform support needs native helpers for macOS and Windows.

This project aims to combine:

```text
AX/UI Tree + Multimodal Vision + OCR/Geometry + App Templates + Safety Confirmation
```

## Repository Hygiene

This public repository excludes local runtime data:

- no user app inventory (`apps.json`);
- no screenshots or OCR artifacts;
- no compiled native helper binaries;
- no app bundles;
- no `node_modules`;
- no secrets or local credentials.

## Quick Start

macOS prototype:

```bash
cd mcp-server
npm install
npm run build

cd ../native/macos-helper
./build.sh
```

Then configure your MCP client to run:

```bash
node /path/to/universal-computer-use-plugin/mcp-server/build/index.js
```

If the helper is not in the default repository location, set:

```bash
export COMPUTER_USE_HELPER_PATH=/absolute/path/to/WorkBuddyComputerUseHelper
export COMPUTER_USE_INDEX_DIR=$HOME/.universal-computer-use/app-index
```

## Safety

High-risk actions must require explicit confirmation, including but not limited to:

- sending messages or emails;
- deleting files or records;
- payment, transfer, shopping, order placement;
- password, login, account, or privacy settings;
- irreversible system or application configuration changes.

See [SECURITY.md](SECURITY.md).

## Roadmap

1. macOS alpha: visual loop, pointer overlay, safety confirmation, and WPS-style incomplete-AX support.
2. Windows alpha: UI Automation helper, screenshot capture, keyboard/mouse runtime.
3. Cross-platform MCP plugin packaging.
4. Public beta after reliability, safety, and audit requirements are met.

## License

MIT License. See [LICENSE](LICENSE).
