# AGENTS.md

Check command:

```bash
bun run check
```

## Irreducible invariants

- Keep all persistence, sandbox execution, and frontend assets (including Monaco workers) 100% self-hosted with zero external cloud or CDN dependencies.
- Never allow untrusted collection scripts or MCP uploads to access host filesystem paths, network globals, or Bun/Node APIs outside the isolated VM sandbox and validated UUID upload paths.
- Keep user-facing Russian UI strings localized in Russian while keeping code, comments, docs, and commits in English.

### Definition of done

- **English only** across code, comments, docs, commits, issues, and PRs (except localization).
- **Branching & PRs:** never commit to `main` or merge locally; branch off `origin/main` as `<type>/<short-task>` (`fix/`, `feat/`, `refactor/`, `chore/`), one cohesive change per PR, squash-merge on GitHub.
- **PR title & commits:** conventional commit with a required scope (enforced by `.github/workflows/pr-title.yml`; add new scopes there) and zero AI attribution in commits, PR title, or PR body.
- **Before opening:** `bun run check` green, then open the PR and report its URL.
