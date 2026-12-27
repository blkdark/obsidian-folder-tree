import type {
	ApplyRootOptions,
	ParseResult,
	ParseWarning,
	TreeEntry,
	TreeNode,
} from "./types";

const INVALID_NAME_CHARS = /[\\/:*?"<>|]/;
const TAB_WIDTH = 4;

/**
 * Known alphabetic file extensions treated automatically as blank files
 * when no explicit "file:" / "archivo:" prefix or trailing "/" is given.
 * Numeric suffixes (like "v1.0" or "2026.01") stay folders.
 */
const KNOWN_FILE_EXTENSIONS = new Set([
	"md",
	"markdown",
	"txt",
	"canvas",
	"base",
	"excalidraw",
	"pdf",
	"doc",
	"docx",
	"odt",
	"rtf",
	"xls",
	"xlsx",
	"ods",
	"csv",
	"tsv",
	"ppt",
	"pptx",
	"odp",
	"json",
	"yaml",
	"yml",
	"toml",
	"xml",
	"html",
	"htm",
	"css",
	"js",
	"mjs",
	"cjs",
	"ts",
	"tsx",
	"jsx",
	"py",
	"java",
	"c",
	"cpp",
	"h",
	"cs",
	"go",
	"rs",
	"sql",
	"sh",
	"ps1",
	"tex",
	"bib",
	"png",
	"jpg",
	"jpeg",
	"gif",
	"webp",
	"svg",
	"bmp",
	"ico",
	"mp3",
	"wav",
	"m4a",
	"ogg",
	"flac",
	"mp4",
	"mkv",
	"webm",
	"mov",
	"zip",
	"rar",
	"7z",
]);

interface ParsedLine {
	lineNumber: number;
	indent: number;
	hasBullet: boolean;
	kind: TreeNode["kind"];
	name: string;
	sourcePath?: string;
	alias?: string;
}

interface StackEntry {
	indent: number;
	hasBullet: boolean;
	node: TreeNode;
}

/**
 * Counts leading indentation columns, expanding tabs to TAB_WIDTH spaces.
 */
function measureIndent(rawLeading: string): number {
	let cols = 0;
	for (const ch of rawLeading) {
		if (ch === "\t") {
			cols += TAB_WIDTH - (cols % TAB_WIDTH);
		} else {
			cols += 1;
		}
	}
	return cols;
}

export function getPathBasename(filePath: string): string {
	const normalized = filePath.replace(/\\/g, "/");
	const parts = normalized.split("/");
	return parts[parts.length - 1] ?? normalized;
}

function hasKnownFileExtension(name: string): boolean {
	const match = name.match(/\.([A-Za-z0-9]+)$/);
	if (!match) {
		return false;
	}
	if (match.index === 0) {
		return false;
	}
	return KNOWN_FILE_EXTENSIONS.has(match[1].toLowerCase());
}

/**
 * Parses a single non-empty line into indentation, bullet flag, node kind, and metadata.
 * Supported forms (also keeps Spanish prefixes "archivo:" / "carpeta:" for backward compatibility):
 * - Folder:     "FolderA", "- FolderB", "         -FolderE", "folder.md/", "folder: name"
 * - Blank file: "file: notes.md", "file: data.xyz", "notes.md", "sheet.xlsx"
 * - Vault copy: "[[path/in/vault/file.ext]]" or "[[path/file.ext|new-name.ext]]"
 */
function parseLine(
	rawLine: string,
	lineNumber: number
): { parsed: ParsedLine | null; warning?: string } {
	const cleaned = rawLine.replace(/\r$/, "");
	if (cleaned.trim().length === 0) {
		return { parsed: null };
	}

	const match = cleaned.match(/^([ \t]*)(?:([-*+])[ \t]*)?(.*)$/);
	if (!match) {
		return { parsed: null };
	}

	const leading = match[1] ?? "";
	const bullet = match[2];
	const rawBody = (match[3] ?? "").trim();

	if (!rawBody) {
		return {
			parsed: null,
			warning: bullet ? "Bullet line without a name; it will be ignored." : undefined,
		};
	}

	const indent = measureIndent(leading);
	const hasBullet = Boolean(bullet);

	// 1. Wikilink copy from vault: [[source/path.ext]] or [[source/path.ext|alias.ext]]
	const wikiMatch = rawBody.match(/^\[\[(.*?)\]\]$/);
	if (wikiMatch) {
		const inner = wikiMatch[1].trim();
		const pipeIndex = inner.indexOf("|");
		const sourcePath = (pipeIndex >= 0 ? inner.slice(0, pipeIndex) : inner).trim();
		const alias = pipeIndex >= 0 ? inner.slice(pipeIndex + 1).trim() : undefined;

		if (!sourcePath) {
			return {
				parsed: null,
				warning: "Empty link [[...]]; specify a vault file path.",
			};
		}

		const displayName = alias && alias.length > 0 ? alias : getPathBasename(sourcePath);

		return {
			parsed: {
				lineNumber,
				indent,
				hasBullet,
				kind: "copy-file",
				name: displayName,
				sourcePath,
				alias: alias && alias.length > 0 ? alias : undefined,
			},
		};
	}

	// 2. Explicit folder prefix: "folder: name" (or legacy "carpeta: name")
	const folderPrefixMatch = rawBody.match(/^(?:folder|carpeta)\s*:\s*(.*)$/i);
	if (folderPrefixMatch) {
		const folderName = folderPrefixMatch[1].replace(/\/+$/, "").trim();
		if (!folderName) {
			return {
				parsed: null,
				warning: 'Missing folder name after "folder:".',
			};
		}
		return {
			parsed: {
				lineNumber,
				indent,
				hasBullet,
				kind: "folder",
				name: folderName,
			},
		};
	}

	// 3. Explicit blank file prefix: "file: name.ext" (or legacy "archivo: name.ext")
	const filePrefixMatch = rawBody.match(/^(?:file|archivo)\s*:\s*(.*)$/i);
	if (filePrefixMatch) {
		const fileName = filePrefixMatch[1].trim();
		if (!fileName) {
			return {
				parsed: null,
				warning: 'Missing file name after "file:".',
			};
		}
		return {
			parsed: {
				lineNumber,
				indent,
				hasBullet,
				kind: "blank-file",
				name: fileName,
			},
		};
	}

	// 4. Trailing slash explicitly marks a folder (e.g. "notes.md/")
	if (rawBody.endsWith("/") && rawBody.length > 1) {
		const folderName = rawBody.replace(/\/+$/, "").trim();
		return {
			parsed: {
				lineNumber,
				indent,
				hasBullet,
				kind: "folder",
				name: folderName,
			},
		};
	}

	// 5. Shorthand blank file if it ends with a known alphabetic file extension
	if (hasKnownFileExtension(rawBody)) {
		return {
			parsed: {
				lineNumber,
				indent,
				hasBullet,
				kind: "blank-file",
				name: rawBody,
			},
		};
	}

	// 6. Default: folder
	return {
		parsed: {
			lineNumber,
			indent,
			hasBullet,
			kind: "folder",
			name: rawBody,
		},
	};
}

/**
 * Compares nesting precedence of two lines.
 * A bullet line at indent N nests inside a non-bullet line at indent N.
 */
function isAtSameOrHigherLevel(candidate: ParsedLine, ancestor: StackEntry): boolean {
	if (candidate.indent !== ancestor.indent) {
		return candidate.indent < ancestor.indent;
	}
	const candidateRank = candidate.hasBullet ? 1 : 0;
	const ancestorRank = ancestor.hasBullet ? 1 : 0;
	return candidateRank <= ancestorRank;
}

/**
 * Checks whether a folder or file name is valid across Windows, macOS, Linux, and Obsidian.
 */
export function validateEntryName(name: string, kind: "folder" | "file" = "folder"): string | null {
	const label = kind === "folder" ? "Folder" : "File";
	const trimmed = name.trim();
	if (!trimmed) {
		return `${label} name cannot be empty.`;
	}
	if (trimmed === "." || trimmed === "..") {
		return `The name "${trimmed}" is not valid.`;
	}
	if (INVALID_NAME_CHARS.test(trimmed)) {
		return `The name "${trimmed}" contains invalid characters (\\ / : * ? " < > |).`;
	}
	if (trimmed.endsWith(".")) {
		return `The name "${trimmed}" must not end with a period.`;
	}
	return null;
}

/**
 * Backward-compatible alias for folder name validation.
 */
export function validateFolderName(name: string): string | null {
	return validateEntryName(name, "folder");
}

/**
 * Parses a text-based tree definition into folders, blank files, and vault copy entries.
 */
export function parseFolderTree(definition: string): ParseResult {
	const roots: TreeNode[] = [];
	const warnings: ParseWarning[] = [];
	const stack: StackEntry[] = [];

	const lines = definition.split("\n");

	for (let i = 0; i < lines.length; i++) {
		const lineNumber = i + 1;
		const { parsed, warning } = parseLine(lines[i], lineNumber);
		if (warning) {
			warnings.push({ lineNumber, message: warning });
		}
		if (!parsed) {
			continue;
		}

		const validationError = validateEntryName(
			parsed.name,
			parsed.kind === "folder" ? "folder" : "file"
		);
		if (validationError) {
			warnings.push({ lineNumber, message: validationError });
			while (stack.length > 0 && isAtSameOrHigherLevel(parsed, stack[stack.length - 1])) {
				stack.pop();
			}
			continue;
		}

		while (stack.length > 0 && isAtSameOrHigherLevel(parsed, stack[stack.length - 1])) {
			stack.pop();
		}

		const parentChildren = stack.length > 0 ? stack[stack.length - 1].node.children : roots;

		const existingSibling = parentChildren.find(
			(child) => child.kind === parsed.kind && child.name === parsed.name
		);

		if (existingSibling) {
			if (parsed.kind === "folder") {
				warnings.push({
					lineNumber,
					message: `Duplicate folder "${parsed.name}" at this level; it will be reused.`,
				});
				stack.push({
					indent: parsed.indent,
					hasBullet: parsed.hasBullet,
					node: existingSibling,
				});
			} else {
				warnings.push({
					lineNumber,
					message: `Duplicate file "${parsed.name}" at this level; the extra copy will be skipped.`,
				});
			}
			continue;
		}

		const conflictingSibling = parentChildren.find(
			(child) => child.kind !== parsed.kind && child.name === parsed.name
		);
		if (conflictingSibling && (parsed.kind === "folder" || conflictingSibling.kind === "folder")) {
			warnings.push({
				lineNumber,
				message: `Another item named "${parsed.name}" already exists at this level; this may cause a conflict.`,
			});
		}

		const node: TreeNode = {
			kind: parsed.kind,
			name: parsed.name,
			sourcePath: parsed.sourcePath,
			alias: parsed.alias,
			children: [],
			lineNumber,
		};

		parentChildren.push(node);

		// Only folders can contain nested children; do not push files onto the ancestor stack
		if (parsed.kind === "folder") {
			stack.push({
				indent: parsed.indent,
				hasBullet: parsed.hasBullet,
				node,
			});
		}
	}

	return buildParseResult(roots, warnings);
}

/**
 * Serializes a TreeNode forest back into a clean text definition that round-trips
 * accurately through `parseFolderTree`.
 */
export function serializeTreeToDefinition(roots: TreeNode[]): string {
	const lines: string[] = [];

	const serializeFolderName = (name: string): string => {
		const trimmed = name.trim();
		if (!trimmed) {
			return "";
		}
		if (
			/^\[\[.*\]\]$/.test(trimmed) ||
			/^(?:file|archivo|folder|carpeta)\s*:/i.test(trimmed)
		) {
			return `folder: ${trimmed}`;
		}
		if (hasKnownFileExtension(trimmed)) {
			return `${trimmed}/`;
		}
		return trimmed;
	};

	const walk = (nodes: TreeNode[], depth: number) => {
		const indent = "  ".repeat(depth);
		const prefix = depth === 0 ? "" : `${indent}- `;

		for (const node of nodes) {
			const cleanName = node.name.trim();
			if (node.kind === "folder") {
				const serialized = serializeFolderName(cleanName);
				if (!serialized) {
					continue;
				}
				lines.push(`${prefix}${serialized}`);
				if (node.children.length > 0) {
					walk(node.children, depth + 1);
				}
			} else if (node.kind === "blank-file") {
				if (!cleanName) {
					continue;
				}
				lines.push(`${prefix}file: ${cleanName}`);
			} else {
				const source = (node.sourcePath ?? "").trim();
				if (!source) {
					continue;
				}
				const alias = (node.alias ?? "").trim();
				const base = getPathBasename(source);
				if (alias && alias !== base) {
					lines.push(`${prefix}[[${source}|${alias}]]`);
				} else {
					lines.push(`${prefix}[[${source}]]`);
				}
			}
		}
	};

	walk(roots, 0);
	return lines.join("\n");
}

function buildParseResult(roots: TreeNode[], warnings: ParseWarning[]): ParseResult {
	const entries = flattenTreeToEntries(roots);
	const paths = entries.filter((e) => e.kind === "folder").map((e) => e.path);
	const folderCount = paths.length;
	const fileCount = entries.length - folderCount;
	return { roots, entries, paths, folderCount, fileCount, warnings };
}

/**
 * Applies a root folder transformation (direct, wrap inside a new folder,
 * or rename the single top-level folder) without mutating the original nodes.
 */
export function applyRootFolderOption(
	roots: TreeNode[],
	options: ApplyRootOptions
): TreeNode[] {
	const cleanName = (options.rootName ?? "").trim();
	if (options.mode === "direct" || !cleanName) {
		return roots;
	}

	const cloneNode = (node: TreeNode): TreeNode => ({
		...node,
		children: node.children.map(cloneNode),
	});

	if (options.mode === "rename-root" && roots.length === 1 && roots[0].kind === "folder") {
		return [
			{
				...cloneNode(roots[0]),
				name: cleanName,
			},
		];
	}

	return [
		{
			kind: "folder",
			name: cleanName,
			children: roots.map(cloneNode),
			lineNumber: 0,
		},
	];
}

/**
 * Flattens a forest of TreeNodes into parent-before-child relative POSIX entries.
 */
export function flattenTreeToEntries(roots: TreeNode[], prefix = ""): TreeEntry[] {
	const result: TreeEntry[] = [];
	for (const node of roots) {
		const currentPath = prefix ? `${prefix}/${node.name}` : node.name;
		result.push({
			kind: node.kind,
			path: currentPath,
			sourcePath: node.sourcePath,
			alias: node.alias,
			lineNumber: node.lineNumber,
		});
		if (node.kind === "folder" && node.children.length > 0) {
			result.push(...flattenTreeToEntries(node.children, currentPath));
		}
	}
	return result;
}

/**
 * Keeps compatibility for callers that only need folder paths.
 */
export function flattenTreeToPaths(roots: TreeNode[], prefix = ""): string[] {
	return flattenTreeToEntries(roots, prefix)
		.filter((e) => e.kind === "folder")
		.map((e) => e.path);
}

/**
 * Resolves the destination filename for a copied vault file.
 * If an alias has no extension, preserves the source file's extension.
 */
export function resolveCopiedFileName(sourceFileName: string, alias?: string): string {
	if (!alias || !alias.trim()) {
		return sourceFileName;
	}
	const cleanAlias = alias.trim();
	const hasAliasExt = /\.[^./\\]+$/.test(cleanAlias);
	if (hasAliasExt) {
		return cleanAlias;
	}
	const sourceExtMatch = sourceFileName.match(/(\.[^./\\]+)$/);
	return sourceExtMatch ? `${cleanAlias}${sourceExtMatch[1]}` : cleanAlias;
}

export interface PreviewOptions {
	/** Optional callback to check whether a copy-file source exists in the vault. */
	sourceExists?: (sourcePath: string) => boolean;
}

/**
 * Formats a parsed tree as readable Unicode lines for live preview.
 */
export function formatTreePreview(roots: TreeNode[], options?: PreviewOptions): string {
	const lines: string[] = [];

	const walk = (nodes: TreeNode[], prefix: string) => {
		nodes.forEach((node, index) => {
			const isLast = index === nodes.length - 1;
			const branch = isLast ? "└── " : "├── ";

			if (node.kind === "folder") {
				lines.push(`${prefix}${branch}${node.name}/`);
				if (node.children.length > 0) {
					const nextPrefix = prefix + (isLast ? "    " : "│   ");
					walk(node.children, nextPrefix);
				}
			} else if (node.kind === "blank-file") {
				lines.push(`${prefix}${branch}📄 ${node.name} (blank)`);
			} else {
				const source = node.sourcePath ?? "";
				const exists = options?.sourceExists ? options.sourceExists(source) : true;
				const status = exists ? `← ${source}` : `⚠ not found: ${source}`;
				lines.push(`${prefix}${branch}📋 ${node.name} (${status})`);
			}
		});
	};

	walk(roots, "");
	return lines.join("\n");
}
