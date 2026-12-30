<!--
SPDX-FileCopyrightText: 2026 The Fisher Slopworks Co
SPDX-License-Identifier: AGPL-3.0-or-later
-->

# Hearth

Hearth is a self-hosted household manager and home inventory app with custom collections and schemas, multi-user accounts, and offline-first storage. Automate your lists with sandboxed TypeScript scripts, or connect Claude, ChatGPT, Cursor, and other MCP clients through the built-in MCP server with OAuth 2.1.

- **Custom collections:** Build lists with 8 field types, including text, long text, numbers with units, dates, selects, checkboxes, multi-photo attachments, and cross-list relations.
- **TypeScript script editor:** Write sandboxed automations in the built-in editor with live type-checking generated from your collection schemas.
- **MCP server with OAuth 2.1:** Connect your own AI subscription over OAuth 2.1 and PKCE to search items, log updates, inspect photos, and run scripts.
- **Multi-user accounts:** Share one instance across a household with roles and expiring one-time invite links.
- **100% local and offline:** Stores everything in SQLite and local uploads, with bundled fonts, strict CSP, and zero external requests.

## Quick start

Start Hearth with Docker Compose (data and uploaded photos persist in `./data`):

```bash
docker compose up -d
```

Or run directly with Bun:

```bash
bun install && bun run build && bun run start
```

Open `http://localhost:3100` to create your admin account.

## Connecting an AI client (MCP)

Add `http://localhost:3100/mcp` in Claude, ChatGPT, Cursor, or any MCP client. OAuth 2.1 discovery and PKCE handle sign-in automatically, and connected clients can be reviewed or revoked in the web UI.

## Password reset

```bash
docker exec -it hearth-hearth-1 /app/hearth reset-password <username>
```

## License

Licensed under [AGPL-3.0-or-later](LICENSE).
