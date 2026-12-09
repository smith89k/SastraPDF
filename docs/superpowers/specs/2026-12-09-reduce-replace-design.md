# Right-click Reduce file size: replace, or keep the original as a backup

2026-12-09. Small change. The user: "right click reduce file size should have option replace or rename original to
name backup or original"; picked A (ask in the task window).

## Why
Today File Explorer › Sastra PDF › Reduce file size always writes `<name>_reduced.pdf` next to the PDF. The user often
wants the smaller file to BE the file (same name), either dropping the big one or keeping it under another name.

## Approaches
- **A. Ask in the task window (picked).** One question per click, before any work. One extra click, but replacing a
  file is hard to undo, so a question first is safer.
- B. Three entries in the right-click menu (Reduce file size ▸ …). No extra click, but a deeper menu, a DLL change, and
  "Replace" is easy to hit by mistake.

## Design
- After the click the task window shows, before reading anything:
  "Reduce file size of Report.pdf" (or "of 3 PDFs") and three round options:
  - **Save a copy** — Report_reduced.pdf (today's behaviour)
  - **Replace the original** — the smaller file takes Report.pdf's place
  - **Keep the original as Report_original.pdf** — the original is renamed, the smaller file takes its name
  Buttons Cancel / Reduce (Reduce = primary, has the focus). Enter = Reduce, Esc = Cancel (nothing done, window
  closes as a cancelled run). Four buttons in a row would not fit the 440 px window, hence radios.
- The option chosen last time is picked (localStorage `sastra-reduce-mode`: `copy` | `replace` | `backup`); first time:
  Save a copy.
- Save a copy: exactly as today, "already there" question included.
- Keep the original: the backup names `<base>_original.pdf` go through the same "already there" question
  (`name-clashes` / `resolve-names`): Replace overwrites an old backup, Keep both numbers it (" (2)").
- Safety (main process, one new handler `swap-in { filePath, data, backup }`):
  1. write the smaller file to a temporary name in the SAME folder (so the moves are renames on one drive);
  2. backup: rename the original to the backup name;
  3. rename the temporary file to the original name;
  on any failure undo what was done (temporary file deleted, original renamed back) and report it as a problem line.
  So the original is never lost: it is either untouched, replaced by a finished file, or renamed.
- A file that can't be made smaller is left alone, as today ("already as small as it can be — nothing changed").
- Protected / damaged files: as today (nothing changed).
- Done line as today: "2 files saved · 18.6 MB → 4.9 MB" ("replaced" wording for replace/backup).

## Not changed
- The main window's Save ▾ › Save as Reduced Size PDF (still a Save dialog; the open tab stays the original).
- The right-click menu itself (no DLL or package change).

## Left to the builder
- Exact wording of problem lines (file open in another program → "it's open in another program, so it wasn't
  replaced"; read-only → "no permission").
- If the replaced PDF is also open as a tab in Sastra PDF, that tab keeps the old bytes (as when any other program
  changes the file). Not handled.

## Tests
- Playwright task-window test: each option, the remembered choice, Cancel/Esc, backup name clash (Replace / Keep both),
  not-smaller file untouched, a locked original (held open) stays untouched with a problem line.
- What's new entry at release.
