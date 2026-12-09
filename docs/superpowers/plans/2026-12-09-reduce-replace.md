# Right-click Reduce: replace or keep a backup — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The task window asks how to save before a right-click Reduce file size: a copy, replace the original, or keep the original as `<base>_original.pdf`.

**Architecture:** The safe file swap lives in explorer-menu.js (no Electron, `node --test`), wired by one main.js handler
`swap-in` and preload `swapIn`. task.html gets a choice block; task.js asks once per batch and calls `swapIn` for
replace / backup.

**Tech Stack:** Electron 44, plain JS, node:test, playwright-core (tests in the session scratchpad `t\`).

**Spec:** docs/superpowers/specs/2026-12-09-reduce-replace-design.md

## Global Constraints
- Backup name `<base>_original.pdf`; copy name stays `<base>_reduced.pdf` (`Reduce.reducedName`).
- localStorage key `sastra-reduce-mode`, values `copy` | `replace` | `backup`; default `copy`.
- Task window stays 440 px wide; no Windows message boxes.
- The original is never lost: untouched, replaced by a finished file, or renamed.
- No change to menu.cpp, manifests or the main window's Save as Reduced Size PDF.

## Review Focus
- The original is open in another program (Acrobat holds it): rename fails → original untouched, temp file gone, problem line.
- A read-only original → "no permission", original untouched.
- Several PDFs, one fails half-way: the others still done, sizes counted only for done ones.
- Esc on the choice → nothing written, window ends as a cancelled run.
- Backup name already there → the usual Replace / Keep both question; Keep both gives `_original (2).pdf`.

---

### Task 1: `swapIn` — the safe swap

**Files:** Modify `explorer-menu.js` (add + export `swapIn`); Modify `main.js` (handler `swap-in`); Modify `preload.js`
(`swapIn`); Test `t\unit\swap.test.js`.

**Interfaces:** Produces `swapIn(filePath: string, data: Uint8Array|Buffer, backupName?: string) → Promise<void>`
(throws the fs error after undoing); preload `desk.swapIn(filePath, data, backupName)`.

- [ ] Write tests: replace → file holds new bytes, no `*.sastra-tmp` left; backup → `<dir>\X_original.pdf` holds old
  bytes, file holds new; locked original (opened with `fs.openSync(p, 'r')` keeps no share-delete on Windows) → throws,
  original bytes unchanged, no temp left, no backup left; read-only original → throws (EPERM), unchanged.
- [ ] Run, see them fail (swapIn not exported).
- [ ] Implement: temp = `<file>.<pid>.sastra-tmp` in the same folder; write; if backup: rename original → backup; rename
  temp → original; on error: unlink temp, rename backup back if it was moved, rethrow. Read-only original: check
  `fs.access(W_OK)` first (rename over a read-only target is allowed on Windows only for the backup route).
- [ ] Run, pass. Commit.

### Task 2: the choice in the task window

**Files:** Modify `app/task.html` (block `#choose` with three radios `name="mode"` values copy/replace/backup, labels
`#mCopyName` / `#mBackupName`, buttons `#bGo` "Reduce" primary + reuses `#bNo` Cancel), `app/task.js` (`chooseMode`,
`reduceBatch`); Test `t\reduce-replace-test.js`.

**Interfaces:** Consumes `desk.swapIn`. `chooseMode(jobs) → Promise<'copy'|'replace'|'backup'|null>`.

- [ ] Write the Playwright test (fake task launch: `--sastra-task=reduce --sastra-list=<%TEMP%\Sastra PDF\menu-*.txt>`):
  1 choice shows, default copy, title names the file; 2 copy → `_reduced.pdf`, original same bytes; 3 remembered choice
  on the next run; 4 replace → original smaller, no `_reduced`, no temp; 5 backup → `_original.pdf` = old bytes, file
  smaller; 6 backup clash → question, Keep both → `_original (2).pdf`; 7 Esc → nothing written, done counter rises;
  8 locked original → problem line, bytes unchanged; 9 not-smaller file → untouched, problem line.
- [ ] Run, see them fail.
- [ ] Implement: radios styled as the app's (16 × 16 round, accent when ticked); Enter = Reduce, Esc = Cancel; store the
  choice; copy = old path; backup = clash question on `<base>_original.pdf` then `swapIn(path, bytes, finalName)`;
  replace = `swapIn(path, bytes)`. Done line "N files saved" / "N files replaced". Problem for a not-smaller file:
  "… is already as small as it can be — nothing changed".
- [ ] Run, pass. Commit.

### Task 3: docs + notes
- [ ] CLAUDE.md (Explorer menu, task window), What's new: an entry is written at release time (the version isn't
  chosen yet) — note it in the Status. Commit.
