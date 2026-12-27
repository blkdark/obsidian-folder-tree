# Obsidian Folder Tree Templates

An Obsidian plugin to create reusable folder trees, blank files, and copies of existing vault files by **right-clicking** any folder in the file explorer.

## Features

- **Visual button-based tree builder** (default): build templates without typing dashes or indentation—use buttons right on each row to add subfolders, blank files, vault file copies, reorder (`↑` / `↓`), collapse/expand, or delete items.
- **Optional Text mode**: switch any template between **Visual** and **Text** modes at any time.
- **Folder context menu**: right-click any folder and select a template under **Create folder tree** (direct submenu or searchable modal picker).
- **Configurable initial folder per template**:
  - **Directly in selected folder (no prompt)**.
  - **Ask for name (replace root folder)**: prompts for a name before creating and replaces the single top-level folder (or wraps multiple roots inside it).
  - **Ask for name (wrap template in new folder)**: creates a new folder with the entered name and places the whole template inside.
  - The prompt modal also includes a **Create directly here** button whenever you want to skip the initial folder for that run.
- **Blank files & copies of vault files (any extension)**:
  - Create blank files (e.g. `notes.md`, `sheet.xlsx`, or any custom extension).
  - Copy existing files from anywhere in your vault (`.md`, `.pdf`, `.docx`, `.xlsx`, `.png`, `.canvas`, etc.), with optional renaming when copied.
- **Safe with existing items**: never overwrites files; existing folders are reused and existing files are skipped.
- **Mobile & desktop compatible** (`isDesktopOnly: false`).

## Text mode syntax (optional)

```text
FolderA
  - FolderB
    - FolderE
    - notes.md
    - [[Templates/Guide.pdf]]
    - [[Templates/Class.md|Class 01.md]]
  - file: summary.txt
  - FolderC
```

- Spaces or tabs control nesting; dashes (`-`, `*`, `+`) are optional with or without a following space.
- Append `/` to a name (e.g. `folder.md/`) or prefix with `folder:` to force a folder.
- Prefix with `file:` to force a blank file for any extension.
- Use `[[path/to/file.ext]]` or `[[path/to/file.ext|NewName.ext]]` to copy an existing vault file.
- Legacy `archivo:` / `carpeta:` prefixes from earlier versions remain supported.

## Installation & auto-updates via BRAT (Recommended)

1. Install **Obsidian42 - BRAT** from Community Plugins.
2. Open **Settings → BRAT → Beta Plugin List → Add Beta plugin**.
3. Enter the repository URL:
   ```text
   https://github.com/blkdark/obsidian-folder-tree
   ```
4. Click **Add Plugin** and enable **Folder Tree Templates** in **Settings → Community plugins**.
5. Future releases are automatically detected and updated by BRAT (your `data.json` templates are preserved).

## Manual installation

1. Download `manifest.json`, `main.js`, and `styles.css` from the [latest release](https://github.com/blkdark/obsidian-folder-tree/releases/latest).
2. Copy them into:
   ```text
   <your-vault>/.obsidian/plugins/obsidian-folder-tree/
   ```
3. Reload Community Plugins in Obsidian and enable **Folder Tree Templates**.

## Development & releasing updates

```bash
npm install
npm test      # Run unit tests
npm run build # Type-check and bundle main.js
npm run dev   # Watch mode
```

To publish a new BRAT-compatible release (GitHub Actions builds and attaches `main.js`, `manifest.json`, and `styles.css` automatically):

1. Bump `version` (without `v`) in `manifest.json`, `package.json`, and add an entry in `versions.json`.
2. Commit and push to `main`.
3. Create and push the matching version tag (e.g. `1.3.0`, no `v` prefix):
   ```bash
   git tag 1.3.0
   git push origin main --tags
   ```
