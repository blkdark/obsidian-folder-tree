# Obsidian Folder Tree Templates

An Obsidian plugin to create reusable folder trees, blank files, and copies of existing vault files by **right-clicking** any folder in the file explorer.

## Features

- **Visual button-based tree builder**: build templates with buttons on every row—add subfolders, blank files, or copies of vault files; move items **up (`↑`)**, **down (`↓`)**, **out/left (`←`)**, or **in/right (`→`)**; collapse/expand folders; or delete items.
- **Classic text tree Preview tab**: switch each template between **Visual** and **Preview** to inspect the complete `├──` / `└──` monospace tree at a glance.
- **Clean vault file rows**: copied files show only their name until you click them, which reveals the source path and a **Change file...** button.
- **Folder context menu**: right-click any folder and select a template under **Create folder tree** (direct submenu or searchable modal picker).
- **Configurable initial folder per template**:
  - **Directly in selected folder (no prompt)**.
  - **Ask for name (replace root folder)**: prompts for a name before creating and replaces the single top-level folder (or wraps multiple roots inside it).
  - **Ask for name (wrap template in new folder)**: creates a new folder with the entered name and places the whole template inside.
  - The prompt modal also includes a **Create directly here** button whenever you want to skip the initial folder for that run.
- **Blank files & copies of vault files (any extension)**: copy any file from your vault (`.md`, `.pdf`, `.docx`, `.xlsx`, `.png`, `.canvas`, etc.) with optional renaming.
- **Safe with existing items**: never overwrites files; existing folders are reused and existing files are skipped.
- **Mobile & desktop compatible** (`isDesktopOnly: false`).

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
