# Contributing

Thanks for your interest in Universal Computer Use Plugin.

## Development Rules

- Do not commit local app inventories, screenshots, OCR outputs, logs, backups, compiled helpers, or `node_modules`.
- Keep MCP tool contracts stable and documented.
- GUI automation changes must include an observe-act-confirm test path.
- High-risk action support must include a user confirmation design.
- Platform-specific helper code should live under `native/<platform>-helper/`.

## Branching

- `main`: public stable baseline.
- `v0.3-mac-alpha`: planned macOS alpha work.
- `windows-alpha`: planned Windows helper work.

## Pull Request Checklist

- [ ] No secrets or local absolute paths.
- [ ] No generated runtime inventory files.
- [ ] TypeScript builds successfully.
- [ ] Native helper build steps documented.
- [ ] Tests or manual verification notes included.
- [ ] Safety impact considered.
