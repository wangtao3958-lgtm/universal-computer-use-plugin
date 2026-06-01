# OpenAI Codex for Open Source Application Draft

Official application form:

https://openai.com/form/codex-for-oss/

## Project

Universal Computer Use Plugin

## Repository

https://github.com/wangtao3958-lgtm/universal-computer-use-plugin

## Short Description

Universal Computer Use Plugin is an open-source MCP-based desktop automation runtime that lets AI assistants operate local computers through a standardized, safety-first interface. The project targets multiple AI clients, including WorkBuddy, OpenClaw, Codex-style agents, Claude Code, Cursor, Cline, and other MCP-compatible assistants.

## Why This Project Deserves Support

This project addresses a core gap in the AI agent ecosystem: reliable, safe, cross-platform computer control. Existing approaches often depend on either pure screenshot-based control, which is fragile for coordinate grounding, or pure accessibility-tree control, which fails in applications with incomplete UI trees. Universal Computer Use Plugin is designed as a hybrid runtime combining accessibility trees, screenshots, multimodal semantic understanding, OCR/geometry, app templates, visible operation feedback, user confirmation, and auditability.

The project is intended to be open, reusable, and client-agnostic. Rather than building a WorkBuddy-only feature, it aims to provide a universal plugin/runtime layer that any MCP-compatible assistant can use.

## Current Progress

- macOS MCP server proof-of-concept with 13 tools.
- macOS native helper prototype using Accessibility, CoreGraphics, and keyboard/mouse events.
- App resolution prototype with app path, process name, and accessibility-visible app name separation.
- Documented visual confirmation loop and safety model.
- Product roadmap for macOS alpha, Windows alpha, and cross-platform plugin release.

## How API Credits Would Be Used

API credits would be used to evaluate and build the visual understanding layer:

- screenshot semantic understanding;
- UI target recognition;
- coordinate grounding experiments;
- post-action visual confirmation;
- safety confirmation summaries;
- regression testing across real desktop applications.

## Maintainer Role

Primary maintainer and project lead.

## Notes

The current repository is an early prototype and roadmap package. It is not yet ready for public end-user automation. OpenAI support would help accelerate the visual reasoning and safety layers needed for a reliable open-source computer-use runtime.
