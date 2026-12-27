export type RootFolderMode = "direct" | "prompt-rename-root" | "prompt-wrap";

export type EditorMode = "visual" | "text" | "preview";

export interface FolderTreeTemplate {
	id: string;
	name: string;
	definition: string;
	rootMode: RootFolderMode;
	editorMode?: EditorMode;
}

export interface FolderTreeSettings {
	templates: FolderTreeTemplate[];
	menuMode: "submenu" | "modal";
}

export type TreeNodeKind = "folder" | "blank-file" | "copy-file";

export interface TreeNode {
	kind: TreeNodeKind;
	/** Destination folder or file name (for copy-file without alias, defaults to the source filename). */
	name: string;
	/** For copy-file nodes: raw vault path or wikilink target. */
	sourcePath?: string;
	/** For copy-file nodes: optional explicit alias provided after "|". */
	alias?: string;
	children: TreeNode[];
	lineNumber: number;
}

export interface TreeEntry {
	kind: TreeNodeKind;
	/** Relative POSIX path inside the target folder (or root wrapper). */
	path: string;
	/** Present only when kind === "copy-file". */
	sourcePath?: string;
	/** Present only when kind === "copy-file" and an alias was provided. */
	alias?: string;
	lineNumber: number;
}

export interface ParseWarning {
	lineNumber: number;
	message: string;
}

export interface ParseResult {
	roots: TreeNode[];
	entries: TreeEntry[];
	/** Convenience list of folder paths in creation order. */
	paths: string[];
	folderCount: number;
	fileCount: number;
	warnings: ParseWarning[];
}

export interface CreateTreeResult {
	createdFolders: string[];
	createdFiles: string[];
	copiedFiles: string[];
	existed: string[];
	missingSources: Array<{ path: string; sourcePath: string }>;
	skippedConflicts: string[];
	failed: Array<{ path: string; error: string }>;
}

export interface ApplyRootOptions {
	mode: "direct" | "rename-root" | "wrap";
	rootName?: string;
}

export const DEFAULT_TEMPLATE_DEFINITION = `FolderA
  - FolderB
    - FolderE
    - FolderF
  - FolderC
  - FolderD`;

export const DEFAULT_SETTINGS: FolderTreeSettings = {
	templates: [
		{
			id: "default-example",
			name: "Example",
			definition: DEFAULT_TEMPLATE_DEFINITION,
			rootMode: "direct",
			editorMode: "visual",
		},
	],
	menuMode: "submenu",
};
