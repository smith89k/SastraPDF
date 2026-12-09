# Sastra PDF — Microsoft Store listing texts

Copy these into Partner Center (docs/updates-setup.md section 7). Written for people who find Sastra PDF in the Store.

## What's new in this version

Paste into Partner Center › Store listings › English › "What's new in this version" (1500 characters at most). Every release
gets its own, written from that version's entry in `app/notes.js`; replace this one each time.

Version 1.6.1 (it keeps 1.6.0's lines: if 1.6.0 never reached the Store, people come straight from 1.5.0):

```text
Fixed:
- Khmer in PDF forms shows correctly: words already filled in no longer break apart with stray gaps.
Improved:
- Form boxes use the form's own font, as Acrobat does (for example Khmer OS Content on Cambodian tax forms), on screen, when saved and when printed, when that font is installed on your PC. Without it, Khmer still shows cleanly.
- Reduce file size makes much smaller files, as Acrobat does: pictures are saved as JPEG 2000. An 11-page scanned letter of 7.6 MB now becomes 1.2 MB (it was 2.4 MB). Grey scans stay grey.
New:
- Right-click PDFs in File Explorer › Sastra PDF › Reduce file size now asks how to save: a copy, replace the original, or keep the original as a backup (Report_original.pdf). Your choice is remembered. A PDF that is open in another program or read-only is left as it was.
```

Version 1.6.0:

```text
Improved:
- Reduce file size makes much smaller files, as Acrobat does: pictures are saved as JPEG 2000. An 11-page scanned letter of 7.6 MB now becomes 1.2 MB (it was 2.4 MB). Grey scans stay grey.
New:
- Right-click PDFs in File Explorer › Sastra PDF › Reduce file size now asks how to save: a copy, replace the original, or keep the original as a backup (Report_original.pdf). Your choice is remembered. A PDF that is open in another program or read-only is left as it was.
```

## Description

Sastra PDF (សាស្ត្រា PDF) is a PDF tool for Windows. Open several PDFs as tabs, put pages in order, and combine, split,
rotate, delete and print them. Turn pages into pictures, and pictures into PDFs. Drag pages from one file to another, or
drop PDFs and photos straight into the page list. It reads Khmer and English documents and works offline.

Your files stay on your computer. Sastra PDF has no account, no ads and sends nothing about you or your files.

## Features

- Open many PDFs as tabs; zoom, hand tool, full-window and presentation views
- Organize pages: move, rotate, crop, delete, insert files and pictures, drag pages between files
- Combine and split PDFs; save pages as JPG or PNG pictures
- Print with a preview: poster, several pages per sheet, booklets, both sides
- Right-click PDFs and pictures in File Explorer: Make PDF, Combine, Split, Save as images
- Khmer and English documents; light and dark themes; works offline

## Keywords

pdf, merge, combine PDF files, split PDF pages, khmer

(As submitted on 2026-10-19. Partner Center's keyword box drops spaces you type, so the two with spaces were picked
from its own suggestions.)

## Privacy policy

Sastra PDF does not collect, store or send any personal information. Your PDFs and pictures stay on your computer and
are never uploaded. Sastra PDF has no account, no analytics and no ads. Updates come from the Microsoft Store: the app
asks the Microsoft Store, through Windows, whether a newer version exists, when it starts and every 6 hours; the app
adds nothing about you or your files.

(Partner Center takes this as text: Properties › Privacy policy › Provide privacy policy text. A URL is not needed.
Changed 2026-11-05 for the update panel: paste the new text in the next submission.)

## Short description

Open, organize, combine, split and print PDF files. Your files stay on your computer.

## Copyright and developer

© 2026 smith89k · Developed by Taing Sunnguon

## Restricted capability: runFullTrust

Sastra PDF is a classic desktop app (Electron). It needs full trust to open and save PDF files the user picks anywhere
on the PC, to save several files into a folder the user picks, to print, and to add "Sastra PDF" (Make PDF, Combine,
Split, Images) to the File Explorer menu for PDF files and pictures. Its only network use is asking the Store for updates.

(Partner Center allows 500 characters here: this text only. The notes below go on Supplemental info › Additional
Testing Information.)

## Notes for certification

To try it: open any PDF with Sastra PDF (☰ › File › Open, or right-click a PDF › Open with › Sastra PDF). In File
Explorer, select a PDF or a picture and right-click › Sastra PDF to see the menu (it acts only on the selected files and
asks before replacing any file). The app's only network use is asking the Microsoft Store, through Windows, for a newer
version; a small badge in the top bar shows when one is found.
