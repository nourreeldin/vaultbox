# DESIGN.md: Vaultbox

A neo-brutalist backup and recovery dashboard for an Amazon S3 bucket. This document describes the design in `vaultbox-dashboard-blue-orange.png` so it can be rebuilt consistently in code.

## 1. Product summary

- **Job to do:** back up files to S3, see what is stored and what it costs, and recover anything: an older version of a file or a deleted file.
- **Audience:** one person or a small team managing their own bucket. There are no sign-up or sign-in screens; the bucket is the only identity shown.
- **Screens covered:** a single dashboard with the sections Files, Version history, Deleted files, and Usage and cost.

## 2. Design principles

1. **Hard edges.** Every container has a thick black border, a hard offset shadow, and square corners. No blur, no gradients, no rounded corners.
2. **Two colors with fixed jobs.** Blue means safe, active, or restoring. Orange means risky or old (delete, old versions). Everything else is black and white.
3. **Structure over decoration.** One grid, one gap size, and the same card pattern everywhere. Layout does the work that color does in other styles.
4. **Type is the loudest element.** Big heavy numbers (storage, cost, restorable counts) are the focal points. Everything else stays quiet and small.
5. **Actions are always labeled.** Buttons use text ("Download", "Delete", "Restore"), never icon-only.

## 3. Color tokens

| Token | Hex | Use |
|---|---|---|
| `--ink` | `#000000` | Text, all borders, shadows, table headers, deleted-data segment |
| `--paper` | `#FFFFFF` | Cards, default buttons, input surfaces |
| `--page` | `#F3F3F0` | Page background |
| `--blue` | `#2F5BFF` | Primary and safe: logo, selected row, current version, Restore buttons, upload progress, "Versioning on" tag, current-files bar segment |
| `--orange` | `#FF6B2C` | Risk and age: Delete buttons, old-versions bar segment, active-nav shadow |
| `--hatch` | `#DDDDDD` | Striped "free space" in the storage bar (45deg on white) |

Contrast: white text on blue is about 5.2:1, and black text on orange is about 7.4:1. Both pass WCAG AA for body text.

Rules:
- Text on a blue surface is white. Text on orange or white is black.
- Never introduce a third accent. State is shown with blue, orange, black, or white only.

## 4. Typography

| Role | Family | Weight | Size | Notes |
|---|---|---|---|---|
| Page title | Archivo Black | 400 | 44px | Letter spacing -0.02em |
| Card title | Archivo Black | 400 | 24px | Line height 1.1 |
| Big number | Archivo Black | 400 | 86px (56px for secondary) | Unit suffix at 34px, e.g. "GB" |
| Table header | Archivo Black | 400 | 14px | White on black |
| Body and table cells | Inter | 600-700 | 16px | |
| Buttons and labels | Inter | 800 | 14px | Sentence case |
| Captions and legends | Inter | 700-800 | 14-15px | |

Rules: sentence case everywhere, no all-caps labels. Numbers in tables are right-aligned. Use at most two families.

## 5. Shape, borders, and shadows

| Element | Border | Shadow |
|---|---|---|
| Page cards | 4px solid black | `8px 8px 0 #000` |
| Logo block | 4px solid black | `6px 6px 0 #000` |
| Active nav item | 3px solid black | `6px 6px 0 var(--orange)` |
| Buttons | 3px solid black | `3px 3px 0 #000` |
| Inner boxes (upload items, sidebar info) | 3px solid black | none |
| Dropzone | 4px dashed black | none |
| Table rows | 3px bottom rule, black | none |

Border radius is `0` everywhere. Shadows are never blurred and never colored, except the active nav item.

## 6. Layout

- **Canvas:** 1600px wide, designed at 2x for export.
- **Shell:** two columns. A 270px sidebar (white, 4px right border) and a fluid main area.
- **Main padding:** 32px top, 44px sides, 52px bottom.
- **Gap between cards:** 28px, horizontally and vertically.
- **Card padding:** 24px.

Main-area rows, top to bottom:

| Row | Columns | Content |
|---|---|---|
| Header | flex, space between | Page title "Files" on the left, tags on the right: "Versioning on" (blue), bucket name (white) |
| Summary | `1.5fr 1fr 1fr` | Storage used, Estimated cost, Restorable |
| Work | `330px 1fr` | Upload, Your files |
| Recovery | `1.35fr 1fr` | Version history, Deleted files |

Sidebar contents: logo block, four nav items (Files, Version history, Deleted files, Usage and cost), then an info box with bucket, region, versioning state, and last backup time.

Alignment: text is left-aligned, numbers and actions are right-aligned, and the dropzone content is centered.

## 7. Components

### Card
White surface, 4px black border, 8px hard shadow, 24px padding, with a Card title at the top.

### Buttons
All buttons: 3px black border, 3px hard shadow, 5px 11px padding, Inter 800 at 14px, sentence-case text.

| Variant | Fill | Text | Used for |
|---|---|---|---|
| Default | White | Black | Download, In use |
| Primary | Blue | White | Restore, Choose files |
| Destructive | Orange | Black | Delete |

Spacing between adjacent buttons is 6px. The label must name the action; the same word is used for the button and any confirmation of it.

### Tag (chip)
3px black border, 6px 12px padding, Inter 800 at 14px. White by default, blue with white text for status (for example "Versioning on").

### Table
- Header row: black fill, white Archivo Black at 14px, 11px 12px padding.
- Body rows: 12px padding, 3px black bottom rule, Inter 700.
- Selected row: blue fill, white text. Buttons inside it keep their normal fills.
- Columns: text left, numbers and actions right.

Tables are used for files, versions, and deleted files so that the three lists read the same way.

### Storage bar
- Height 44px, 4px black border, segments separated by 4px black rules.
- Segments in order: current files (blue), old versions (orange), deleted (black), then free space as gray 45deg hatching on white.
- Legend below with 14px squares, each in a 3px black border, and a one-line "31.6 GB left of 100 GB" caption.

### Cost breakdown
A big dollar figure, then three label-and-value rows (Storage, Requests, Downloads), each separated by a 3px black rule.

### Upload
- Dropzone: 4px dashed black border, 30px 16px padding, centered. Heading "Drop files here", a hint "Up to 5 GB per file", and a primary "Choose files" button.
- Upload item: 3px black box with file name left and status right (percent or "Saved"), above a 16px progress bar with a 3px border and a blue fill.

### Sidebar navigation
Stacked 3px-bordered boxes, 16px apart. The active item is black with white text and an orange hard shadow. Inactive items are white.

## 8. Content and copy

- Sentence case, plain verbs, active voice. Name things by what people do: "Files", "Deleted files", "Restore this version".
- Consistent verbs: Upload, Download, Delete, Restore. A button and the message that follows it use the same verb.
- Deleted files state their recovery window: "Deleted files stay restorable for 30 days."
- Dates are short ("Nov 17"), with time only where versions need to be told apart ("Nov 17, 14:02").
- Sizes use MB and GB with one decimal for GB.

## 9. Sample data (as designed)

**Usage:** 68.4 GB of 100 GB. Current 52.1 GB, old versions 12.3 GB, deleted 4.0 GB, 31.6 GB left.

**Estimated monthly cost:** $1.84, made up of storage $1.57 (68.4 GB x $0.023, the S3 Standard rate), requests $0.09, and downloads $0.18. The request and download amounts are placeholders.

**Restorable:** 58 old versions, 3 deleted files.

**Files:** quarterly-report.xlsx (4.2 MB, 5 versions), family-photos-2026.zip (18.6 GB, 2), website-db-dump.sql (2.4 GB, 14), brand-assets.fig (312 MB, 8, selected), lease-signed.pdf (1.8 MB, 3), notes-archive.md (84 KB, 21).

**Versions of brand-assets.fig:** v8 current (Nov 17, 14:02, 312 MB), v7 (Nov 12, 308 MB), v6 (Nov 3, 305 MB), v5 (Oct 21, 291 MB).

**Deleted:** tax-2025-final.pdf (Nov 15), old-logo-pack.zip (Nov 9), client-notes.docx (Nov 2).

## 10. S3 behavior the design assumes

- Bucket versioning is on. Each save creates a new version.
- **Restore a version:** copy the chosen version to become the current one. Older versions are kept.
- **Delete:** adds a delete marker. The file moves to Deleted files and the data stays.
- **Restore a deleted file:** remove the delete marker.
- **Empty trash:** permanently removes versions. This is the only truly destructive action and needs a confirmation step.
- **Cost:** counts storage across current files, old versions, and deleted-but-retained data, plus request and download charges.

## 11. Accessibility

- Text and background pairs meet AA (see Section 3).
- State is never carried by color alone: the selected row is also labeled "(current)", and the storage legend names every segment.
- Interactive elements need a visible keyboard focus state. Use a 3px offset outline in black, with a white inner ring on blue surfaces.
- Targets are at least 32px tall, with 6px between them.

## 12. Do and don't

**Do**
- Keep every card on the 28px grid with 4px borders and 8px shadows.
- Use blue for recovery and orange for removal, consistently.
- Let one big number per card carry the hierarchy.

**Don't**
- Add rounded corners, blur, gradients, or soft shadows.
- Add a third accent color.
- Use all-caps labels or icon-only buttons.
- Add sign-in, sign-up, or account screens.
