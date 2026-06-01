# Security Policy

Universal Computer Use Plugin controls local applications and can therefore affect user data. Treat it as a high-trust component.

## Current Security Status

This repository is not ready for untrusted public end-user automation. The macOS implementation is a prototype and should be used in controlled environments only.

## Required Safety Model

Agents using this plugin must follow:

1. Observe current state before acting.
2. Explain high-risk actions before execution.
3. Ask for explicit user confirmation for high-risk actions.
4. Execute the action.
5. Verify the result visually or structurally.
6. Log the action and result.

## High-Risk Actions

The following must require explicit user confirmation:

- sending messages, emails, comments, posts, or files;
- placing orders or making payments;
- changing passwords, account settings, privacy settings, or security settings;
- deleting files, chats, database records, documents, or projects;
- publishing content;
- installing software or changing system permissions;
- submitting forms containing personal, financial, medical, legal, or business-sensitive data.

## Sensitive Data

The plugin should not persist screenshots, app trees, OCR output, clipboard contents, or app inventories unless the user explicitly opts in.

Runtime data such as `apps.json`, screenshots, OCR TSV files, logs, and backups are intentionally ignored by this repository.

## Reporting Issues

Please open a GitHub issue for security design problems that do not expose private data. For sensitive reports, contact the maintainers privately once a project security contact is published.
