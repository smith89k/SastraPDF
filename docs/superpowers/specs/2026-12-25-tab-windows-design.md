# Tabs in their own windows — design

2026-12-25. Asked for by the user: "if open 2 file, can i move 1 tab to separate window?" → "yes, add it like acrobat";
and on the two things first left out (single pages between windows, combining across windows): "make it too".

## Why
Seeing two PDFs next to each other, or on two screens, without losing work that isn't saved.

## What it does (approved in the conversation)
- **Drag a tab out** and it becomes its own window where it is let go. The app starts maximized, so "out" also means onto
  the page area of its own window, not only outside it. Also: right-click the tab › Move to new window, and
  ☰ › File › Move Tab to New Window.
- **Drag it back** onto any Sastra window's tab row; a red line shows where it lands. Right-click the tab also lists the
  other windows ("Move to the window with Report.pdf"): two maximized windows on one screen can't see each other.
- Dragging a tab along its own row changes the order.
- The file moves **as it is**: unsaved changes, marks, form values, undo and redo steps, selection, page and zoom.
- The X closes one window and asks about that window's unsaved files. ☰ › File › Exit asks about all windows first, then
  closes them; Cancel in any question closes nothing. A window whose last tab was moved away closes by itself.
- Files opened from Windows go to the window used last. A file already open in any window: that window comes to the front.
- **Pages between windows**: thumbnails dragged onto another window's Pages panel (or a tab there) are **copied**, as
  between two tabs (the user's rule of 2026-10-19). One undo step there; the source keeps its pages.
- **Combine across windows**: the Combine list shows the files of the other windows too, marked "other window" and not
  ticked to start with. The result opens in the window where Combine was clicked.

Not included: a setting to open every PDF in its own window; remembering windows after a restart.

## Approaches
1. **Each window is a full Sastra window (its own page), the open file is handed over** — chosen. The app already works
   per page; main.js stops assuming one window.
2. One page driving several windows: all the app's code reads one `document`; it would have to be rewritten.
3. Open the file again from disk in a new window: easy, but unsaved work, undo and marks would be lost.

## How
### windows.js (new, main process, no Electron inside, `node --test` works)
Keeps the main windows, last used first, each with the list of its open files (told by its page). Carries requests from
one page to another by token; a request to a window that closes is answered `{ error: 'gone' }`, so nobody waits forever.
Works out where a new window goes (`placeWindow`).
### main.js
`win` is gone: every request answers the window that asked, menu commands go to the window whose menu it is, broadcasts
(Store update, title bar colours) go to all, "an update is ready" to the one in front. Closing is per window.
### app/windows.js (new, `window.SastraWindows`)
Dragging tabs, the tab's right-click menu, packing and unpacking a file, lending pages, the other windows' files.
- **Never lost**: the source keeps its tab until the other window says the file is open there. If that fails, a new
  window closes again and the tab stays. While moving, the source window doesn't take clicks.
- Bytes go over one piece at a time (undo steps can hold many versions of a big file), each version once: steps that
  share bytes still share them afterwards (undo compares them).
- **Esc**: inside any Sastra window a real drop arrives only when the mouse was let go. Outside (desktop, another
  program) Windows says "nothing" both for a drop and for Esc, so the page waits 300 ms for the Esc key's release. Nor
  can a "yes" be trusted there: many web pages accept any drop. A tab counts as taken only when a Sastra window took it.
- Which window a drag comes from is in the drag's type name (`application/x-sastra-tab-w3`), the only thing readable
  before the drop.
### Unsaved questions
Closing: this window's files. Installing an update closes every window, so it names every window's unsaved files.

## Constraints
No new library. Nothing goes over the network. Protected files can move to another window (nothing is rewritten), but
their pages can't be copied or combined, as today. The plain-browser fallback keeps working (reordering only).
