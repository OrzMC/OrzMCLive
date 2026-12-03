# OrzMC Live — AI Agent Instructions

## 1. Project status and hard boundary

This repository is currently **design-only**. The goal is to refine the architecture, product requirements, technical choices, protocols, security model, deployment plan, and acceptance criteria.

**Do not start implementation.** Do not add production plugin/backend/web/camera code, deploy services, change the live OrzMC server, or modify other OrzMC repositories unless the user explicitly authorizes that scope.

A proposed design is not an approved implementation decision. Mark uncertain items as `OPEN`, assumptions as `ASSUMPTION`, and confirmed decisions as `ACCEPTED`.

## 2. Read before acting

At the start of each task, read:
1. `README.md`
2. `docs/roadmap/README.md`
3. Relevant architecture, security, protocol, or decision documents
4. Existing ADRs related to the task

Do not ask the user to repeat information already documented here.

## 3. Design-first workflow

For every proposed change:
1. Identify the user problem and affected subsystem.
2. Inspect the current documents and avoid duplicating existing decisions.
3. Describe options, trade-offs, dependencies, operational cost, failure modes, and security implications.
4. Separate verified facts from assumptions and open questions.
5. Update the smallest relevant set of documents.
6. Add or update an ADR for decisions that affect architecture, interfaces, security, data ownership, or deployment.
7. Update the roadmap and validation checklist when scope or acceptance criteria change.
8. Summarize changed files, decisions, unresolved questions, and next review point.

Do not silently convert an open question into a decision.

## 4. Safety and scope

- Never expose RCON, server console, secrets, tokens, stream keys, or arbitrary command execution to the public Web.
- Camera commands must be allow-listed and authorized by the backend.
- The camera account must not receive OP by default.
- Respect player observation opt-outs and privacy controls.
- Never modify `OrzMC/OrzMCPlugin`, `OrzMC/RealTime`, the live server, or other repositories without explicit authorization.
- Do not claim compatibility based only on a mod/plugin listing. Verify game version, loader/platform, API, release status, and test evidence.
- Do not add credentials or real production identifiers to docs, examples, fixtures, or commits.

## 5. Technical accuracy

Current known environment: Paper 26.2, Java 25, OrzMC server. These are project context, not proof that a candidate plugin/mod supports this environment.

Distinguish clearly:
- Paper plugin vs Fabric/NeoForge client mod
- Server-side capability vs client-side rendering/control
- OBS local output state vs actual platform ingest/playback health
- WebSocket transport vs authorization and lease semantics
- BlueMap map rendering vs authoritative player-state source

## 6. Document conventions

- Primary documentation language: Simplified Chinese.
- Keep identifiers, protocol field names, code symbols, and upstream project names in their canonical form.
- Use `docs/decisions/NNNN-short-title.md` for ADRs.
- Every ADR includes Status, Context, Options, Decision, Consequences, and Validation.
- Label unresolved items explicitly as `待决策`.
- Prefer diagrams-as-text (Mermaid) as maintainable source; raster diagrams are supplementary assets.
- Keep docs internally consistent; update cross-references when moving files.

## 7. Git workflow

- Prefer a focused branch and pull request for substantial changes.
- Use descriptive commit messages.
- Do not merge PRs or alter repository settings unless explicitly asked.
- Avoid broad rewrites when a focused change is sufficient.
- Before finishing, inspect the diff and check links, filenames, and decision status.

## 8. Definition of done for a design task

A design task is complete only when:
- The problem and scope are clear.
- Options and trade-offs are documented.
- Open questions are visible.
- Security, privacy, reliability, and operations have been considered.
- Validation and acceptance criteria are testable.
- No unauthorized implementation work has been introduced.
