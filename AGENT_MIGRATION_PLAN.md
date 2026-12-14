# Agent-Agnostic Migration Plan & Session Runbook

> **Goal:** Make both the **Lucarne engine repository** and **every game folder managed by `lucarne dev`** first-class, agent-agnostic environments where **Claude Code** (including local `2.1.263` and `2.1.277+`), **OpenAI Codex**, **Google Antigravity**, and other standard-compliant agents (**OpenCode**, **Cursor**, **GitHub Copilot**) work at full native capacity—with **one source of truth**, **zero duplicated instructions**, and **automated tests** preventing drift.

---

## How Any Coding Agent Should Use This Document (Read First)

You are executing **one coding session** of a sequential migration. Follow this protocol strictly so the next agent session can resume seamlessly from this file alone.

### Session Protocol
1. **Check where to resume:**
   - Read the [Session Status Tracker](#session-status-tracker) below to find the first session not marked `DONE`.
   - Read **all entries** in [Session Logs](#session-logs) (especially the latest entry) to check for blockers, discoveries, changed file paths/APIs, or plan adjustments from earlier sessions.
   - If the latest session is `BLOCKED` or `PARTIAL`, resolve or continue that session before moving on—unless its log explicitly instructs otherwise.
2. **Start cleanly:**
   - Run `git status -s` to confirm the working tree matches the previous session's log. *(Note: `D HANDOVER.md` is an intentional pre-existing deletion in the working tree—do not restore it.)*
   - Read only the files listed under **"Files to read first"** for your target session (plus the relevant folder's `AGENTS.md` / `CLAUDE.md` before editing files there).
3. **Execute one session only:**
   - Complete **only** the active session's numbered tasks. Do **not** pull work forward from later sessions, and do **not** add forward references to files/scripts that will only be created in a later session (`tests/docs.test.mjs` checks that every named engine path exists!).
   - Keep code and prose strictly in English, minimal, and faithful to the repo's conventions (`CLAUDE.md` / `AGENTS.md`).
4. **Verify before finishing:**
   - Run every command listed in the session's **Exit Criteria & Verification** section. Every session must leave `npm test` and `npm run typecheck` green (unless the session is explicitly blocked, in which case record the exact failure in the log).
5. **Update this file before ending your session (mandatory):**
   - Update the session's `Status` in both the [Session Status Tracker](#session-status-tracker) and the session's own header (`PENDING` → `DONE`, `PARTIAL`, or `BLOCKED`).
   - Check off any applicable items in the [Final Verification Checklist](#final-verification-checklist).
   - **If you discovered anything that changes a later session** (new file references, changed line numbers, unexpected test behavior, or revised approach), **edit the affected later session(s) directly** so the next agent has accurate instructions, and summarize what you changed in your log.
   - Append a new entry under [Session Logs](#session-logs) using the [Log Entry Template](#log-entry-template).
   - Report to the user what was completed, exact command results, any blockers/changes to the plan, and which session is next.

---

## Session Status Tracker

| Session | Title | Status | Depends On | Primary Scope |
| :--- | :--- | :--- | :--- | :--- |
| **Session 0** | Plan Organization & Baseline Audit | `DONE` | — | Structured `AGENT_MIGRATION_PLAN.md` into sequential agent sessions and verified baseline repo references |
| **Session 1** | Engine Instructions (`AGENTS.md`), 1-Line Shims & Invariant Tests | `PENDING` | Session 0 | Rename `CLAUDE.md` → `AGENTS.md` (root + 4 subdirs), add `@AGENTS.md` shims, update `tests/docs.test.mjs`, create `tests/agents.test.mjs` |
| **Session 2** | Portable Skills (`.agents/skills/`) & `package.json` Preview Scripts | `PENDING` | Session 1 | Move `online-test` skill to `.agents/skills/`, add `.claude/skills/` wrapper, add `npm run preview:*` scripts, update `.claude/launch.json` + doc refs, extend `tests/agents.test.mjs` & `tests/docs.test.mjs` |
| **Session 3** | Multi-Agent Game Folders (`server/` & `tests/types.test.mjs`) | `PENDING` | Session 2 | Update `server/layout.mjs`, `server/layout.d.mts`, `server/gametypes.mjs`, `server/AGENTS.md`, and `tests/types.test.mjs`; smoke-test `lucarne dev` on a throwaway game |
| **Session 4** | Decisions, Public Docs, Website, Packaging & Build Checks | `PENDING` | Session 3 | Add `decisions/agents.md`, update `decisions/README.md`, `decisions/platforms.md`, `docs/folder.md`, `README.md`, `site/index.html`, `package.json`, `app/electron-builder.config.cjs`; run build + `npm pack --dry-run` |
| **Session 5** | Cross-Agent End-to-End Smoke Tests & Final Sign-off | `PENDING` | Session 4 | Verify Claude Code, Codex, Antigravity discovery/workflows & existing-game safety on repo + throwaway game folder; complete checklist |

---

## Reference Architecture & Invariants

> Keep these invariants intact across all sessions. Do not deviate without recording the reason in `decisions/agents.md` and the session log.

### 1. Cross-Agent Discovery & Capability Matrix

Modern coding agents have converged on **`AGENTS.md`** ([agents.md](https://agents.md)) and **Agent Skills** (`.agents/skills/<name>/SKILL.md`, [agentskills.io](https://agentskills.io)), while retaining distinct discovery paths and import mechanics:

| Capability | Canonical Standard | Claude Code (`2.1.263` local / `2.1.277+`) | OpenAI Codex | Google Antigravity | OpenCode / Others |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Root instructions** | `AGENTS.md` | Reads `CLAUDE.md` first; native `AGENTS.md` fallback begins in `2.1.277` (absent in local `2.1.263`). Supports `@path` imports. | Natively reads `AGENTS.md` (and `AGENTS.override.md`) root → CWD (`project_doc_max_bytes` default `32 KiB`). | Natively reads `AGENTS.md` (or `GEMINI.md`) walking CWD → repo root (`24 KB`/file cap, `20,000`-token rules budget, deduplicated). | Natively reads `AGENTS.md` (`CLAUDE.md` fallback in OpenCode). |
| **Subdirectory / area rules** | `<dir>/AGENTS.md` | Lazy-loads `<dir>/CLAUDE.md` when touching files in `<dir>/`; also supports `.claude/rules/*.md`. | Walks repo root → launch CWD only; does **not** auto-load sibling `<dir>/AGENTS.md` from root unless directed or launched in `<dir>`. | Walks CWD → repo root; does **not** auto-load `<dir>/AGENTS.md` below root when opened at repo root. Also supports `.agents/rules/*.md`. | On-demand or root → CWD depending on client. |
| **File-import syntax** | Standard Markdown links (`[label](path)`) | `@path/to/file.md` expands inline inside `CLAUDE.md`. | **No** `@path` expansion (treated as literal text). | Uses `@[label](path)` inside rule files (not bare `@path`). | Config `instructions` array; no `@path` expansion. |
| **Modular skills** | `.agents/skills/<name>/SKILL.md` (flat 1-level dirs) | Reads `.claude/skills/<name>/SKILL.md`. Local `2.1.263` does not scan `.agents/skills/` and has symlinked-skill guards/quirks. | Natively scans `.agents/skills/*/SKILL.md` from CWD up to repo root. | Natively scans `.agents/skills/*/SKILL.md` (flat 1-level layout) from CWD up to repo root, plus `.agents/skills.json`. | Reads `.agents/skills/*/SKILL.md` (and `.claude/skills/` in OpenCode). |
| **Game-folder engine rules** | `lucarne/AGENTS.md` + native bridges | Auto-loads `.claude/rules/lucarne.md`. | Auto-loads root `AGENTS.md` + `.agents/skills/*/SKILL.md`. **Ignores** `.agents/rules/*.md` and `.claude/rules/*.md`. | Auto-loads `.agents/rules/*.md` (`trigger: always_on`), root `AGENTS.md`, and `.agents/skills/*/SKILL.md`. | Auto-loads root `AGENTS.md` + `.agents/skills/*/SKILL.md`. |
| **Dev server & browser testing** | `npm run preview:*` scripts + capability docs | Reads `.claude/launch.json` for its Browser pane (`preview_start`). | Runs `npm run` in background terminal + drives browser via CDP/Playwright/tool. | Runs `npm run` as background daemon + built-in `browser` subagent. | Runs `npm run` + client browser/terminal tools. |
| **Subagents & lifecycle hooks** | Shared prose constraints in `AGENTS.md` / skills | `.claude/agents/*.md`, `.claude/settings.json` | `.codex/agents/*.toml`, `.codex/hooks.json` | Built-in subagents or `.agents/plugins/*/agents/*.md`, `.agents/hooks.json` | Client-specific |

### 2. Five Core Design Principles
1. **Single source of truth in `AGENTS.md` and `.agents/skills/`:** Every architectural rule, coding convention, and test workflow lives once in `AGENTS.md` or `.agents/skills/<name>/SKILL.md`.
2. **Thin compatibility shims only where required:**
   - Local `claude --version` is `2.1.263 (Claude Code)` (prior to `2.1.277` native `AGENTS.md` fallback). Keep **1-line `CLAUDE.md` shims** (`@AGENTS.md\n`) at root and in `runtime/`, `editor/`, `server/`, `tests/`.
   - Use **non-symlink** wrapper `SKILL.md` files in `.claude/skills/<name>/SKILL.md` pointing to `.agents/skills/<name>/SKILL.md` (avoids Windows `core.symlinks = false` issues and Claude Code's symlinked-skill traversal guards).
3. **Explicit routing for progressive disclosure:** Root `AGENTS.md` stays lean (well under Codex's `32 KiB` and Antigravity's `24 KB` caps) and includes a routing table instructing any agent to read `runtime/AGENTS.md`, `editor/AGENTS.md`, `server/AGENTS.md`, or `tests/AGENTS.md` before modifying files there.
4. **No tool-specific syntax or jargon in shared docs:** Remove `@docs/README.md` (Claude-only import), `"The Browser pane"`, `"Bash"`, and `"Claude Code's edit tools"`. Expose preview server commands as `npm run preview:*` scripts in `package.json`, with `.claude/launch.json` wrapping them.
5. **Enforce invariants in tests:** Update `tests/docs.test.mjs`, extend `tests/types.test.mjs`, and create `tests/agents.test.mjs` so shims, frontmatter schemas, link resolution, and game-folder outputs cannot silently drift.

### 3. Target Layouts

#### A. Engine Repository Layout (Final Target After Session 4)
```text
AGENTS.md                               # Canonical root instructions (< 10 KB)
CLAUDE.md                               # Exactly 1 line: @AGENTS.md
runtime/AGENTS.md                       # Canonical runtime instructions
runtime/CLAUDE.md                       # @AGENTS.md
editor/AGENTS.md                        # Canonical editor instructions
editor/CLAUDE.md                        # @AGENTS.md
server/AGENTS.md                        # Canonical server instructions
server/CLAUDE.md                        # @AGENTS.md
tests/AGENTS.md                         # Canonical tests instructions
tests/CLAUDE.md                         # @AGENTS.md

.agents/
  skills/
    online-test/
      SKILL.md                          # Canonical skill (portable frontmatter + neutral phrasing)
.claude/
  skills/
    online-test/
      SKILL.md                          # Thin non-symlink wrapper pointing to .agents/skills/online-test/SKILL.md
  launch.json                           # Calls npm run preview:* scripts for in-app preview clients

decisions/agents.md                     # Architectural record of the multi-agent setup
tests/agents.test.mjs                   # Enforces shims, routing table, portable skills, no @ imports
```
*(Why no `.agents/rules/*.md` or `.claude/rules/*.md` in the engine repo: Claude Code lazy-loads `<dir>/CLAUDE.md` → `@AGENTS.md`; Codex and Antigravity read root `AGENTS.md` and follow the routing table. Avoids a third layer of rule files.)*

#### B. Game Folder Layout Written by `lucarne dev` (Final Target After Session 3)
```text
my-game/
  AGENTS.md                             # Starter written ONCE if neither AGENTS.md nor CLAUDE.md exists; never overwritten
  lucarne/
    AGENTS.md                           # Canonical engine rules + guide index (rewritten every start; links: docs/*.md)
    docs/                               # Copy of engine docs/
    lucarne.d.ts                        # Generated API + game types
    shaders/                            # Base GLSL shaders
    render.ts                           # Reference engine pipeline
  .agents/
    rules/
      lucarne.md                        # Antigravity always-on rule (trigger: always_on; links: lucarne/docs/*.md)
    skills/
      lucarne/
        SKILL.md                        # Codex & universal progressive skill pointing to lucarne/AGENTS.md & lucarne/docs/
  .claude/
    rules/
      lucarne.md                        # Claude Code auto-loaded rule (links: lucarne/docs/*.md)
```

> [!IMPORTANT]
> **Critical Link-Resolution Rule for Game Folders:**
> - Inside `lucarne/AGENTS.md`, relative links to guide pages **must** resolve from `lucarne/`, i.e. `[actors.md](docs/actors.md)`.
> - Inside `.claude/rules/lucarne.md` and `.agents/rules/lucarne.md`, paths resolve from the **game root**, i.e. `[actors.md](lucarne/docs/actors.md)` (matching existing `tests/types.test.mjs`).
> - Generate all three from one shared `guideIndex(index, docsPrefix)` helper in `server/gametypes.mjs` (`'docs'` vs `GUIDE_DIR`) so the full guide index is embedded directly in each rule file with zero manual drift and zero wasted read turns at startup.

#### C. Game-Folder Compatibility Matrix (All 4 Real-World Cases)
| Game Folder State | What `lucarne dev` Does | Claude Code Gets | Codex Gets | Antigravity Gets |
| :--- | :--- | :--- | :--- | :--- |
| **1. Brand-new game** (no `AGENTS.md`, no `CLAUDE.md`) | Writes `lucarne/AGENTS.md`, `.claude/rules/lucarne.md`, `.agents/rules/lucarne.md`, `.agents/skills/lucarne/SKILL.md`, and starter `AGENTS.md` | `.claude/rules/lucarne.md` automatically at startup | Root `AGENTS.md` + `lucarne` skill automatically | `.agents/rules/lucarne.md` + root `AGENTS.md` + `lucarne` skill automatically |
| **2. Existing game with `CLAUDE.md` only** | Writes `lucarne/AGENTS.md`, `.claude/rules/lucarne.md`, `.agents/rules/lucarne.md`, `.agents/skills/lucarne/SKILL.md`. Leaves `CLAUDE.md` untouched; does **not** create `AGENTS.md` | Existing `CLAUDE.md` + `.claude/rules/lucarne.md` | `lucarne` skill (`.agents/skills/lucarne/SKILL.md`) automatically | `.agents/rules/lucarne.md` + `lucarne` skill automatically |
| **3. Existing game with custom `AGENTS.md`** | Preserves `AGENTS.md` untouched; writes `lucarne/AGENTS.md`, both rules bridges, and `.agents/skills/lucarne/SKILL.md` | `.claude/rules/lucarne.md` (and `AGENTS.md` on `2.1.277+`) | Existing `AGENTS.md` + `lucarne` skill automatically | Existing `AGENTS.md` + `.agents/rules/lucarne.md` + `lucarne` skill |
| **4. Existing game with both `AGENTS.md` and `CLAUDE.md`** | Preserves both untouched; writes `lucarne/AGENTS.md`, both rules bridges, and `.agents/skills/lucarne/SKILL.md` | `CLAUDE.md` + `.claude/rules/lucarne.md` | `AGENTS.md` + `lucarne` skill | `AGENTS.md` + `.agents/rules/lucarne.md` + `lucarne` skill |

### 4. Complete Audit of Claude Coupling (Baseline Inventory)
- **Engine repo:** `CLAUDE.md`, `runtime/CLAUDE.md`, `editor/CLAUDE.md`, `server/CLAUDE.md`, `tests/CLAUDE.md`, `.claude/skills/online-test/SKILL.md`, `.claude/launch.json`, `package.json`, `app/electron-builder.config.cjs`, `README.md`, `site/index.html`, `decisions/platforms.md`, `tests/docs.test.mjs` (plus `D HANDOVER.md` already deleted in git working tree—leave deleted).
- **Game-folder generator:** `server/layout.mjs`, `server/layout.d.mts`, `server/gametypes.mjs`, `docs/folder.md`, `tests/types.test.mjs`.
- **Already neutral (no rewrite needed):** `server/start.mjs`, `docs/README.md`.

---

## Sequential Coding Sessions

### Session 1 — Engine Instructions (`AGENTS.md`), 1-Line Shims & Invariant Tests
- **Status:** `PENDING`
- **Depends on:** Session 0 (`DONE`)
- **Goal:** Establish `AGENTS.md` as the single source of truth for engine repo instructions, add 1-line `CLAUDE.md` shims for backwards compatibility, update `tests/docs.test.mjs`, and add `tests/agents.test.mjs` to enforce instruction invariants.

#### Files to read first
- `CLAUDE.md`
- `runtime/CLAUDE.md`, `editor/CLAUDE.md`, `server/CLAUDE.md`, `tests/CLAUDE.md`
- `tests/docs.test.mjs`

#### Exact Tasks
1. **Rename instruction files (preserving git history):**
   ```bash
   git mv CLAUDE.md AGENTS.md
   git mv runtime/CLAUDE.md runtime/AGENTS.md
   git mv editor/CLAUDE.md editor/AGENTS.md
   git mv server/CLAUDE.md server/AGENTS.md
   git mv tests/CLAUDE.md tests/AGENTS.md
   ```
2. **Create 1-line `CLAUDE.md` shims** in root, `runtime/`, `editor/`, `server/`, and `tests/`, each containing literally:
   ```markdown
   @AGENTS.md
   ```
   *(End with a single trailing newline: `'@AGENTS.md\n'`.)*
3. **Edit root `AGENTS.md`:**
   - Replace the area-files bullet (formerly line 14) with an explicit routing directive:
     ```markdown
     - `runtime/AGENTS.md`, `editor/AGENTS.md`, `server/AGENTS.md`, `tests/AGENTS.md`: each says
       what the folder does and the rules for changing it. Read the folder's `AGENTS.md` before
       modifying anything there; every agent gets this root file, but not all clients load
       nested files automatically.
     ```
   - Replace `@docs/README.md` (formerly line 98) by adding a standard Markdown link in the `docs/` bullet (formerly lines 9–11):
     ```markdown
     - `docs/`: the guide, for whoever makes a game. `lucarne dev` copies it into every game
       folder, so it describes the engine as it is now. Read [docs/README.md](docs/README.md)
       for the full index and game rules.
     ```
   - Update `## Working here` (formerly lines 81–85):
     - Change `editor/CLAUDE.md` → `editor/AGENTS.md` and `server/CLAUDE.md` → `server/AGENTS.md`.
     - Neutralize `"The Browser pane"` / `"Bash"` phrasing while staying accurate to what exists in Session 1 (in Session 2 this will point to `npm run preview:*` once those scripts exist):
       ```markdown
       - From a game's folder, `.claude/launch.json` of this repo is absent, so start any test
         server as a background command in the terminal and inspect it with your browser tool.
       ```
   - Update `a folder's CLAUDE.md` (formerly line 95) → `a folder's AGENTS.md`.
   - Add a concise `## Agent setup` section (note: `.agents/skills/` is added in Session 2, so phrase this cleanly or introduce the skills sentence in Session 2):
     ```markdown
     ## Agent setup

     Project instructions live in `AGENTS.md` files; each `CLAUDE.md` beside one is a one-line
     `@AGENTS.md` import for Claude Code versions before `2.1.277` and holds no instructions.
     Do not add agent-specific hooks, subagents, commands, or settings: constraints belong in the
     nearest `AGENTS.md`.
     ```
4. **Edit area `AGENTS.md` files:**
   - `runtime/AGENTS.md`: verify no `CLAUDE.md` / tool lock-in mentions exist.
   - `editor/AGENTS.md`: in `## Testing the editor in the browser` (lines 25–30), replace `"Browser pane"` and `"Bash"` with neutral phrasing (start the test editor in the background on port `5174` using `npm run dev -- "$TMPDIR/lucarne-test-game" --port 5174`, or use the `test-editor` launch config where supported, and inspect `http://localhost:5174` in the browser). *(Session 2 will switch this to `npm run preview:test-editor`.)*
   - `server/AGENTS.md`: keep the `gametypes.mjs` description truthful for now (Session 3 updates it when `gametypes.mjs` changes), and neutralize `"preview config"` wording in `## Checking a web build` if desired (Session 2 updates it to `npm run preview:web-build`).
   - `tests/AGENTS.md`: update `CLAUDE.md files` (line 21–22) → `AGENTS.md files`, and document `agents.test.mjs`.
5. **Update `tests/docs.test.mjs`:**
   - Update the top comment (`CLAUDE.md files` → `AGENTS.md files`).
   - In `docs` array (lines 26–32), replace `'CLAUDE.md'` with `'AGENTS.md'` and `${d}/CLAUDE.md` with `${d}/AGENTS.md`. *(Keep `.claude/skills` as-is for now; Session 2 moves skills to `.agents/skills`.)*
6. **Create `tests/agents.test.mjs`:**
   - Verify root `CLAUDE.md` and `runtime/CLAUDE.md`, `editor/CLAUDE.md`, `server/CLAUDE.md`, `tests/CLAUDE.md` exist and equal `'@AGENTS.md\n'`.
   - Verify root `AGENTS.md` names all four area files (`runtime/AGENTS.md`, `editor/AGENTS.md`, `server/AGENTS.md`, `tests/AGENTS.md`) and stays comfortably under size limits (e.g. `< 16 * 1024` bytes).
   - Verify none of the `AGENTS.md` files contain a standalone Claude `@path` import line (`/^@[a-zA-Z0-9._/-]+/m` outside fenced code blocks).

#### Out of Scope (Leave for Later Sessions)
- Do **not** move `.claude/skills/online-test/` yet (Session 2).
- Do **not** add `preview:*` scripts to `package.json` or modify `.claude/launch.json` yet (Session 2).
- Do **not** modify `server/layout.mjs`, `server/gametypes.mjs`, `tests/types.test.mjs`, `docs/folder.md`, `decisions/`, `README.md`, `site/index.html`, or packaging excludes yet (Sessions 3–4).

#### Exit Criteria & Verification
- `npm test` passes (all suites including updated `tests/docs.test.mjs` and new `tests/agents.test.mjs`).
- `npm run typecheck` passes with 0 errors.

#### Session Handoff
Update Session 1 status to `DONE`, record changed files, exact test/typecheck output, and any discoveries or adjustments for Session 2+ in [Session Logs](#session-logs).

---

### Session 2 — Portable Skills (`.agents/skills/`) & `package.json` Preview Scripts
- **Status:** `PENDING`
- **Depends on:** Session 1 (`DONE`)
- **Goal:** Migrate `online-test` to `.agents/skills/` with a non-symlink `.claude/skills/` wrapper, elevate preview server commands into `package.json` (`npm run preview:*`), update `.claude/launch.json` and engine `AGENTS.md` references, and enforce skill portability in tests.

#### Files to read first
- `.claude/skills/online-test/SKILL.md`
- `.claude/launch.json`
- `package.json`, `vite.config.mjs`
- `AGENTS.md`, `editor/AGENTS.md`, `server/AGENTS.md`
- `tests/docs.test.mjs`, `tests/agents.test.mjs`

#### Exact Tasks
1. **Move canonical skill:**
   ```bash
   mkdir -p .agents/skills
   git mv .claude/skills/online-test .agents/skills/online-test
   ```
2. **Make `.agents/skills/online-test/SKILL.md` agent-agnostic:**
   - Replace line 8 (*"The Browser pane cannot do it: its WebRTC never connects."*) with:
     ```markdown
     Built-in agent browser panes and browser subagents cannot connect two WebRTC peers reliably.
     Drive two separate headless Chrome processes instead, one page each, through the Chrome
     DevTools Protocol (a hidden tab gets no frames, so each needs its own process).
     ```
   - Update step 1 to recommend `npm run preview:test-editor` in the background (or `npm run dev -- "$TMPDIR/lucarne-test-game" --port 5174 --local-meet` when testing local meeting point changes).
3. **Create the non-symlink Claude wrapper at `.claude/skills/online-test/SKILL.md`:**
   ```markdown
   ---
   name: online-test
   description: Test Lucarne's online play between two real pages (a host and a guest over WebRTC), for a change to runtime/net/, server/meet.mjs or server/worker.mjs, or to check that two players can join and play.
   ---

   Read and follow `.agents/skills/online-test/SKILL.md` at the repository root. That file is the
   single source of truth for this procedure; this wrapper only enables discovery in Claude Code.
   ```
4. **Move preview server commands into `package.json` and refactor `.claude/launch.json`:**
   - Add to `package.json` `"scripts"`:
     ```json
     "preview:test-editor": "node bin/lucarne.mjs dev \"${TMPDIR:-/tmp}/lucarne-test-game\" --port 5174",
     "preview:web-build": "npx vite preview --outDir \"${TMPDIR:-/tmp}/lucarne-test-build\" --port 5175 --strictPort",
     "preview:site": "npx vite preview --outDir ../dist --port 5176 --strictPort"
     ```
     *(Verify `preview:site`: `vite.config.mjs` sets `root: 'editor'`, so `--outDir ../dist` resolves to repo-root `dist/`.)*
   - Update `.claude/launch.json` configurations `test-editor`, `web-build`, and `site` to invoke `npm run preview:test-editor`, `npm run preview:web-build`, and `npm run preview:site` (keep `lutin` on `5173` as-is).
5. **Update `AGENTS.md`, `editor/AGENTS.md`, and `server/AGENTS.md` to reference the new scripts & `.agents/skills/`:**
   - `AGENTS.md` (`## Working here`): document `preview:test-editor` (`5174`), `preview:web-build` (`5175`), `preview:site` (`5176`) in `package.json`, noting `.claude/launch.json` wraps them for in-app preview panes, and from a game folder start the background command directly.
   - `AGENTS.md` (`## Agent setup`): add that on-demand procedures live in `.agents/skills/` (`.claude/skills/` only wraps them), and workflows belong in `.agents/skills/`.
   - `editor/AGENTS.md` (`## Testing the editor in the browser`): reference `npm run preview:test-editor` in the background (or `test-editor` launch config) and opening `http://localhost:5174`.
   - `server/AGENTS.md` (`## Checking a web build`): reference `npm run preview:web-build` on port `5175` (or `web-build` launch config).
6. **Update `tests/docs.test.mjs`:**
   - Scan `...files('.agents/skills', (n) => n === 'SKILL.md')` and `...files('.claude/skills', (n) => n === 'SKILL.md')` in `docs`.
7. **Extend `tests/agents.test.mjs` for skill portability & parity:**
   - Every directory `<name>` under `.agents/skills/` has a `SKILL.md` (not a symlink) with YAML frontmatter where:
     - `name` equals `<name>` and matches `^[a-z0-9-]+$`.
     - `description` is a non-empty string.
     - Frontmatter keys stay strictly within portable `agentskills.io` keys (`name`, `description`, `license`, `compatibility`, `metadata`, `allowed-tools`)—forbidding Claude-only keys (`context`, `agent`, `model`, `disable-model-invocation`, `user-invocable`).
   - Every canonical skill `<name>` under `.agents/skills/` has a matching `.claude/skills/<name>/SKILL.md` wrapper (not a symlink!) whose `name` and `description` match and whose body references `.agents/skills/<name>/SKILL.md`.
   - Neither `.agents/skills/` nor `.claude/skills/` contains symlinks (`lstatSync().isSymbolicLink()` is `false`).

#### Out of Scope (Leave for Later Sessions)
- Do **not** modify `server/layout.mjs`, `server/gametypes.mjs`, `tests/types.test.mjs`, `docs/folder.md`, `decisions/`, `README.md`, `site/index.html`, or packaging excludes yet (Sessions 3–4).

#### Exit Criteria & Verification
- `npm test` passes.
- `npm run typecheck` passes.
- Smoke-test `npm run preview:test-editor` briefly in the background (confirm it binds/serves on port `5174`, then kill it and remove `"${TMPDIR:-/tmp}/lucarne-test-game"` if created). Never touch port `5173`.

#### Session Handoff
Update Session 2 status to `DONE`, record changed files, test/smoke results, and any discoveries or adjustments for Sessions 3–5 in [Session Logs](#session-logs).

---

### Session 3 — Multi-Agent Game Folders (`server/` & `tests/types.test.mjs`)
- **Status:** `PENDING`
- **Depends on:** Session 2 (`DONE`)
- **Goal:** Make `lucarne dev` generate canonical `lucarne/AGENTS.md`, bridges for Claude Code (`.claude/rules/lucarne.md`), Antigravity (`.agents/rules/lucarne.md`), Codex/universal skills (`.agents/skills/lucarne/SKILL.md`), and a write-once starter `AGENTS.md` (only when neither `AGENTS.md` nor `CLAUDE.md` exists), verified by `tests/types.test.mjs` and a throwaway game smoke test.

#### Files to read first
- `server/layout.mjs` and `server/layout.d.mts`
- `server/gametypes.mjs`
- `server/AGENTS.md`
- `tests/types.test.mjs` (especially lines 245–265)

#### Exact Tasks
1. **Update `server/layout.mjs` & `server/layout.d.mts`:**
   - Replace `AGENT_RULES_FILE` with typed constants:
     ```js
     /** The game's own notes for AI agents: written once if absent when starting a new game, never overwritten. */
     export const AGENTS_FILE = 'AGENTS.md'
     /** Optional legacy Claude-specific notes file a game may already have. */
     export const CLAUDE_FILE = 'CLAUDE.md'
     /** The engine's rules and guide index inside `lucarne/`, rewritten at every start. */
     export const ENGINE_AGENTS_FILE = 'lucarne/AGENTS.md'
     /** Antigravity always-on rules bridge, rewritten at every start. */
     export const ANTIGRAVITY_RULES_FILE = '.agents/rules/lucarne.md'
     /** Codex / cross-agent progressive skill pointing to `lucarne/AGENTS.md` and `lucarne/docs/`. */
     export const AGENTS_SKILL_FILE = '.agents/skills/lucarne/SKILL.md'
     /** Claude Code rules bridge, rewritten at every start. */
     export const CLAUDE_RULES_FILE = '.claude/rules/lucarne.md'
     ```
   - Mirror the exact `export const ...` string literal types in `server/layout.d.mts`.
   - Update the header comment in `server/layout.mjs` (line 5) to list `lucarne/ (..., AGENTS.md)`, `.agents/rules/lucarne.md`, `.agents/skills/lucarne/SKILL.md`, `.claude/rules/lucarne.md`, and starter `AGENTS.md`.
2. **Update `server/gametypes.mjs`:**
   - Extract `guideIndex(index, docsPrefix)` so relative links resolve accurately both from `lucarne/AGENTS.md` (`docsPrefix = 'docs'`) and from root-scoped bridges (`docsPrefix = GUIDE_DIR`, i.e. `'lucarne/docs'`).
   - Implement clean builders:
     - `engineAgentRules(index)` → `lucarne/AGENTS.md` (header notice, Lucarne version, `ENGINE_SOURCE` URL, *"Write the game's own notes in `AGENTS.md` at the game root"*, and `guideIndex(index, 'docs')`).
     - `claudeRules(index)` → `.claude/rules/lucarne.md` (same rules + `guideIndex(index, GUIDE_DIR)`).
     - `antigravityRules(index)` → `.agents/rules/lucarne.md` starting with:
       ```yaml
       ---
       trigger: always_on
       description: Lucarne engine rules, API location, and guide index for this game.
       ---
       ```
       followed by the same rules + `guideIndex(index, GUIDE_DIR)`.
     - `agentSkill()` → `.agents/skills/lucarne/SKILL.md`:
       ```markdown
       ---
       name: lucarne
       description: Use whenever creating, editing, testing, or debugging any actor, service, map, sprite, tileset, shader, render.ts, song, or sound in this Lucarne game.
       ---

       # Working on this Lucarne game

       1. Read `lucarne/AGENTS.md` for the engine rules and guide index (`lucarne/docs/`).
       2. Check `lucarne/lucarne.d.ts` for exact typed APIs (`Tag`, `Layer`, `Tileset`, `Shaders`, `RenderValues`).
       3. Read `lucarne/docs/testing.md` before running or driving the game via `?play` and `window.lucarne`.
       ```
     - `starterGameAgents()` → minimal initial root `AGENTS.md`:
       ```markdown
       # Game notes

       This game is made with Lucarne. Read `lucarne/AGENTS.md` before changing anything: it
       contains the engine's rules and the guide index (`lucarne/docs/`). The typed engine API is
       `lucarne/lucarne.d.ts`.

       Write this game's own notes for AI agents below (`lucarne dev` creates this file only when
       neither `AGENTS.md` nor `CLAUDE.md` exists, and never modifies it afterwards).
       ```
   - Update `writeGameGuide(gameDir)`:
     - Always write (via `writeFiles` idempotent temp+rename): `ENGINE_AGENTS_FILE`, `CLAUDE_RULES_FILE`, `ANTIGRAVITY_RULES_FILE`, `AGENTS_SKILL_FILE`.
     - Conditionally write `AGENTS_FILE` **only if** neither `AGENTS.md` nor `CLAUDE.md` exists in `gameDir` (`!fs.existsSync(path.join(gameDir, AGENTS_FILE)) && !fs.existsSync(path.join(gameDir, CLAUDE_FILE))`). Never overwrite an existing `AGENTS.md` or `CLAUDE.md`.
   - Update file header comments in `server/gametypes.mjs` (lines 11, 19).
3. **Update `server/AGENTS.md`:**
   - Update the `gametypes.mjs` bullet (around line 18) so it accurately documents `lucarne/AGENTS.md`, `.agents/rules/lucarne.md`, `.agents/skills/lucarne/SKILL.md`, `.claude/rules/lucarne.md`, and write-once `AGENTS.md` (created only when neither `AGENTS.md` nor `CLAUDE.md` exists).
4. **Update `tests/types.test.mjs` (lines 249–265):**
   - Assert `lucarne/AGENTS.md`, `.claude/rules/lucarne.md`, `.agents/rules/lucarne.md`, `.agents/skills/lucarne/SKILL.md`, and starter `AGENTS.md` are created on a fresh game folder.
   - Verify `lucarne/AGENTS.md` links (`docs/actors.md`) resolve relative to `lucarne/`, while `.claude/rules/lucarne.md` and `.agents/rules/lucarne.md` links (`lucarne/docs/actors.md`) resolve relative to the game root.
   - Verify `.agents/rules/lucarne.md` has `trigger: always_on` frontmatter and `.agents/skills/lucarne/SKILL.md` has `name: lucarne` and a non-empty `description`.
   - Test non-overwrite behavior across the compatibility matrix:
     - Folder with custom `AGENTS.md` → content preserved byte-for-byte after `writeGameGuide()`, while `lucarne/AGENTS.md`, bridges, and skill are updated.
     - Folder with existing `CLAUDE.md` and no `AGENTS.md` → `CLAUDE.md` preserved byte-for-byte and `AGENTS.md` is **not** created.
5. **Manual smoke check on a throwaway game (never port `5173`):**
   - Run `node bin/lucarne.mjs dev "${TMPDIR:-/tmp}/lucarne-agent-test" --port 5174` briefly, verify all generated files exist, stop the server, edit `${TMPDIR:-/tmp}/lucarne-agent-test/AGENTS.md`, restart the server briefly, confirm the custom edit was preserved, stop the server, and delete `"${TMPDIR:-/tmp}/lucarne-agent-test"`.

#### Out of Scope (Leave for Later Sessions)
- Do **not** create `decisions/agents.md` or update `docs/folder.md`, `decisions/platforms.md`, `README.md`, `site/index.html`, or packaging exclusions yet (Session 4).

#### Exit Criteria & Verification
- `npm test` passes.
- `npm run typecheck` passes.
- Throwaway game smoke test passed and temporary directory was cleaned up.

#### Session Handoff
Update Session 3 status to `DONE`, record changed files, test/smoke results, and any discoveries or adjustments for Sessions 4–5 in [Session Logs](#session-logs).

---

### Session 4 — Decisions, Public Docs, Website, Packaging & Build Checks
- **Status:** `PENDING`
- **Depends on:** Session 3 (`DONE`)
- **Goal:** Record the architectural decision in `decisions/agents.md`, update all user/contributor-facing docs (`docs/folder.md`, `decisions/platforms.md`, `README.md`, `site/index.html`), update npm/Electron packaging exclusions, and verify the full build and tarball contents.

#### Files to read first
- `decisions/README.md`
- `decisions/platforms.md`
- `docs/folder.md`
- `README.md`
- `site/index.html` (around lines 240–250 and 480–495)
- `package.json` (lines 30–45) and `app/electron-builder.config.cjs` (lines 45–60)
- `tests/docs.test.mjs`

#### Exact Tasks
1. **Create `decisions/agents.md` and index it in `decisions/README.md`:**
   Record concisely in the repo's decision format (Rule / Why / Rejected / Open):
   - **`AGENTS.md` as the single source of truth; 1-line `CLAUDE.md` shims (`@AGENTS.md`)**: Why (local Claude Code `2.1.263` predates `2.1.277` native `AGENTS.md`); Rejected (parallel prose, committed symlinks on Windows / edit-through-symlink issues, `GEMINI.md` or `.cursorrules` sprawl).
   - **Area `AGENTS.md` files + root routing table**: Why (Codex and Antigravity do not auto-load sibling subdirectory files when launched from repo root).
   - **Canonical skills in `.agents/skills/` + non-symlink `.claude/skills/` wrappers**: Why (portable `agentskills.io` spec, avoids Claude Code symlinked-skill issues).
   - **Preview scripts in `package.json`, wrapped by `.claude/launch.json`**: Why (all agents can run `npm run preview:*`, while in-app browser panes keep working).
   - **Game folders (`lucarne/AGENTS.md` + `.agents/rules` + `.agents/skills` + `.claude/rules` + write-once `AGENTS.md`)**: Why (covers Claude Code, Antigravity, and Codex even on existing games with custom `AGENTS.md`, without touching user-owned files).
   - **No agent-specific subagents or lifecycle hooks in the repo**.
   - **Open:** Remove `CLAUDE.md` shims and `.claude/skills/` wrappers once Claude Code `>= 2.1.281` with native `AGENTS.md` and `.agents/skills/` is standard for contributors.
2. **Update `docs/folder.md` and `decisions/platforms.md`:**
   - `docs/folder.md`: update the directory tree (lines 45–47) and prose (lines 51–56) to document `lucarne/AGENTS.md`, `.agents/rules/lucarne.md`, `.agents/skills/lucarne/SKILL.md`, `.claude/rules/lucarne.md`, and user-owned `AGENTS.md` (created once if neither `AGENTS.md` nor `CLAUDE.md` exists).
   - `decisions/platforms.md`: update line 46 (`.claude/rules/lucarne.md` → `lucarne/AGENTS.md` and agent bridges) and line 61 (*"Claude Code's edit tools refuse a file changed since they read it"* → *"edit tools that check file freshness since they read it"*).
3. **Update `README.md` and `site/index.html`:**
   - `README.md`: update line 73 (*"Most of the code is written by AI coding agents (Claude, Codex, Antigravity), and commits say which"*), update `[CLAUDE.md](CLAUDE.md)` links (lines 78, 95) to `[AGENTS.md](AGENTS.md)`, and add a short note on the `AGENTS.md` + `.agents/skills/` standard.
   - `site/index.html`: update line 484 link (`CLAUDE.md` → `AGENTS.md`) and line 242 comment (`CLAUDE.md` → `AGENTS.md`).
4. **Update packaging exclusions:**
   - `package.json`: update `"files"` (line 37) to include `"!**/AGENTS.md"` and `"!**/CLAUDE.md"`.
   - `app/electron-builder.config.cjs`: update `files` (line 53) to include `'!**/AGENTS.md'` next to `'!**/CLAUDE.md'`.
5. **Confirm `tests/docs.test.mjs` coverage & run full build/pack verification:**
   - Verify `tests/docs.test.mjs` covers `AGENTS.md`, `runtime/AGENTS.md`, `editor/AGENTS.md`, `server/AGENTS.md`, `tests/AGENTS.md`, `decisions/agents.md`, `.agents/skills/**/SKILL.md`, and `.claude/skills/**/SKILL.md`, and all link/`ENGINE_PATH` checks pass.
   - Run `npm test`, `npm run typecheck`, `npm run build`, and `npm pack --dry-run` (confirming zero `AGENTS.md`, `CLAUDE.md`, `.agents/`, or `.claude/` files in the tarball).

#### Out of Scope (Leave for Session 5)
- Live multi-agent CLI/tool smoke testing across Claude Code, Codex, and Antigravity (Session 5).

#### Exit Criteria & Verification
- `npm test` passes.
- `npm run typecheck` passes.
- `npm run build` succeeds cleanly.
- `npm pack --dry-run` shows no `AGENTS.md`, `CLAUDE.md`, `.agents/`, or `.claude/` files in the tarball.

#### Session Handoff
Update Session 4 status to `DONE`, check off the Automated Verification items in [Final Verification Checklist](#final-verification-checklist), and log results + any nuances for Session 5 in [Session Logs](#session-logs).

---

### Session 5 — Cross-Agent End-to-End Smoke Tests & Final Sign-off
- **Status:** `PENDING`
- **Depends on:** Session 4 (`DONE`)
- **Goal:** Verify real-world agent discovery and behavior across Claude Code, Codex, and Antigravity (both in the engine repo and on throwaway game folders), confirm existing-game safety, and sign off the Final Verification Checklist.

#### Files to read first
- `AGENTS.md`
- `.agents/skills/online-test/SKILL.md` and `.claude/skills/online-test/SKILL.md`
- `decisions/agents.md`
- Previous entries in [Session Logs](#session-logs)

#### Exact Tasks
1. **Verify cross-agent behavior on the engine repo & throwaway game folders (never port `5173`):**
   - **Claude Code (`2.1.263` / `2.1.277+`):** Verify root `CLAUDE.md` → `@AGENTS.md`, `runtime/CLAUDE.md` → `runtime/AGENTS.md`, `.claude/skills/online-test/SKILL.md` discovery, and `.claude/rules/lucarne.md` in a throwaway game folder.
   - **OpenAI Codex:** Verify root `AGENTS.md` + routing table discovery, `.agents/skills/online-test/SKILL.md` discovery, and `.agents/skills/lucarne/SKILL.md` discovery in both fresh and existing game folders.
   - **Google Antigravity:** Verify root `AGENTS.md` + `.agents/skills/online-test/SKILL.md` discovery, `npm run preview:test-editor` background startup + `http://localhost:5174` inspection, and `.agents/rules/lucarne.md` (`always_on`) + `.agents/skills/lucarne/SKILL.md` in a throwaway game folder.
   - **Existing game safety:** Test `lucarne dev` against throwaway folders pre-populated with (a) custom `AGENTS.md`, (b) `CLAUDE.md` only, and (c) both `AGENTS.md` and `CLAUDE.md`, confirming user files are never overwritten or duplicated, then delete throwaway folders.
2. **Final hygiene check:**
   - Run `npm test` and `npm run typecheck` one final time if any fix was made.
   - Check `git status -s` and `git diff --stat` to ensure no stray temporary files or accidental edits remain (`D HANDOVER.md` is expected unless the user asks to commit).
   - Check off all verified items in [Final Verification Checklist](#final-verification-checklist).

#### Exit Criteria & Verification
- All items in [Final Verification Checklist](#final-verification-checklist) are checked off (or any unavailable local CLI is explicitly noted as skipped/blocked in the log).
- `npm test` and `npm run typecheck` pass.

#### Session Handoff
Update Session 5 status to `DONE` and write the final summary entry in [Session Logs](#session-logs).

---

## Final Verification Checklist

### Automated Verification
- [ ] `npm run typecheck` passes with 0 errors.
- [ ] `npm test` passes (including `tests/docs.test.mjs`, `tests/agents.test.mjs`, `tests/types.test.mjs`).
- [ ] `npm run build` succeeds cleanly (including `site/index.html` build).
- [ ] `npm pack --dry-run` confirms no `AGENTS.md`, `CLAUDE.md`, `.agents/`, or `.claude/` files are included in the npm tarball.

### Cross-Agent Smoke Tests (Engine Repo + Throwaway Game Folder)
- [ ] **Claude Code (`2.1.263`):** Root `CLAUDE.md` expands `@AGENTS.md`; editing in `runtime/` lazy-loads `runtime/CLAUDE.md` → `runtime/AGENTS.md`; `/online-test` discovers `.claude/skills/online-test/SKILL.md` wrapper; in a game folder, `.claude/rules/lucarne.md` loads at startup.
- [ ] **Claude Code (`2.1.277+`):** Still loads cleanly via shims without duplication.
- [ ] **OpenAI Codex:** Loads root `AGENTS.md` at repo root and reads area `AGENTS.md` via routing table (or auto-loads `runtime/AGENTS.md` with `--cd runtime`); discovers `.agents/skills/online-test`; in both fresh and existing game folders, discovers `.agents/skills/lucarne/SKILL.md`.
- [ ] **Google Antigravity:** Loads root `AGENTS.md` and discovers `.agents/skills/online-test`; runs `npm run preview:test-editor` in background and inspects `http://localhost:5174` via `browser` subagent; in game folders, loads `.agents/rules/lucarne.md` (`always_on`) and `.agents/skills/lucarne/SKILL.md`.
- [ ] **Existing game safety:** Running `lucarne dev` on a game with an existing `AGENTS.md` or `CLAUDE.md` never overwrites or creates conflicting root instruction files.

---

## Session Logs

### Log Entry Template
Copy this template when appending your session log below:

```markdown
### Session <N> — <Title>
- **Date:** YYYY-MM-DD
- **Agent / Model:** <agent client & model>
- **Status:** `DONE` | `PARTIAL` | `BLOCKED`
- **Commit / Git State:** <commit hash or uncommitted/staged summary>
- **What Changed:**
  - <bullet list of created/renamed/edited files>
- **Verification Results:**
  - `<command>` — <exact pass/fail result>
- **Discoveries & Gotchas:**
  - <anything future sessions must know, or "None">
- **Blockers:**
  - <exact blocker + what is needed to unblock, or "None">
- **Plan Updates Made:**
  - <which later session sections were edited and why, or "None">
- **Next Session:** <Session N+1 (or "Complete")>
```

---

### Session 0 — Plan Organization & Baseline Audit
- **Date:** 2026-12-14
- **Agent / Model:** Antigravity / Gemini 4 Hydrogen (High)
- **Status:** `DONE`
- **Commit / Git State:** Uncommitted (`D HANDOVER.md`, `?? AGENT_MIGRATION_PLAN.md`)
- **What Changed:**
  - Reorganized `AGENT_MIGRATION_PLAN.md` from a 4-commit outline into a self-contained 5-session sequential coding runbook with a status tracker, explicit resume/handoff protocol, and persistent session logging.
- **Verification Results:**
  - Inspected `CLAUDE.md`, `runtime/CLAUDE.md`, `editor/CLAUDE.md`, `server/CLAUDE.md`, `tests/CLAUDE.md`, `.claude/skills/online-test/SKILL.md`, `.claude/launch.json`, `package.json`, `vite.config.mjs`, `app/electron-builder.config.cjs`, `server/layout.mjs`, `server/layout.d.mts`, `server/gametypes.mjs`, `tests/docs.test.mjs`, `tests/types.test.mjs`, `docs/folder.md`, `decisions/README.md`, `decisions/platforms.md`, `README.md`, `site/index.html`, and `git status -s`.
- **Discoveries & Gotchas:**
  - `tests/docs.test.mjs` enforces `ENGINE_PATH` (`/(?<![\w./-])(?:runtime|editor|server|bin|scripts|tests|docs|decisions)\/[\w./*-]*[\w*/]/g`) across all tracked doc and source files—meaning docs must never name an engine path before the session that creates it. Accordingly, `npm run preview:*` references in `AGENTS.md` / `editor/AGENTS.md` / `server/AGENTS.md` were scoped to Session 2 (alongside adding the scripts in `package.json`), and `server/gametypes.mjs` doc updates in `server/AGENTS.md` were scoped to Session 3.
  - `git status -s` currently shows `D HANDOVER.md`; leave it deleted and do not restore it.
  - `rg` is unavailable/blocked in the sandbox (`operation not permitted`); use `grep -rn` if searching from a sandboxed shell.
  - Line numbers cited in the original plan for `README.md`, `docs/folder.md`, `decisions/platforms.md`, `package.json`, `app/electron-builder.config.cjs`, `site/index.html`, `server/layout.mjs`, `server/gametypes.mjs`, and `tests/types.test.mjs` all matched the current files on disk.
- **Blockers:**
  - None
- **Plan Updates Made:**
  - Split the work into 5 cohesive sessions (Sessions 1–4 for implementation/build/pack, Session 5 for live cross-agent smoke verification) and added this logging system.
- **Next Session:** Session 1 — Engine Instructions (`AGENTS.md`), 1-Line Shims & Invariant Tests
