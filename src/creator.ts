import { App, normalizePath, TFile, TFolder } from "obsidian";
import {
	applyRootFolderOption,
	flattenTreeToEntries,
	parseFolderTree,
	resolveCopiedFileName,
	validateEntryName,
} from "./parser";
import type { ApplyRootOptions, CreateTreeResult } from "./types";

/**
 * Joins a base Obsidian folder path with a relative path safely.
 */
function joinVaultPath(basePath: string, relativePath: string): string {
	if (!basePath || basePath === "/") {
		return normalizePath(relativePath);
	}
	return normalizePath(`${basePath}/${relativePath}`);
}

function getParentRelativePath(relPath: string): string {
	const idx = relPath.lastIndexOf("/");
	return idx >= 0 ? relPath.slice(0, idx) : "";
}

/**
 * Resolves a wikilink target or vault-relative path to an existing TFile of any extension.
 */
export function resolveVaultSourceFile(app: App, rawSourcePath: string): TFile | null {
	const trimmed = rawSourcePath.trim();
	if (!trimmed) {
		return null;
	}

	const normalized = normalizePath(trimmed);
	const exact = app.vault.getAbstractFileByPath(normalized);
	if (exact instanceof TFile) {
		return exact;
	}

	const fromLink = app.metadataCache.getFirstLinkpathDest(trimmed, "");
	if (fromLink instanceof TFile) {
		return fromLink;
	}

	const normalizedLower = normalized.toLowerCase();
	const byFallback = app.vault.getFiles().find((file) => {
		const pathLower = file.path.toLowerCase();
		const nameLower = file.name.toLowerCase();
		return pathLower === normalizedLower || nameLower === normalizedLower;
	});

	return byFallback ?? null;
}

/**
 * Creates folders, blank files, and copied vault files defined by `definition`
 * inside `targetFolder`, applying the chosen initial folder behavior.
 */
export async function createFolderTreeInFolder(
	app: App,
	targetFolder: TFolder,
	definition: string,
	rootOptions: ApplyRootOptions = { mode: "direct" }
): Promise<CreateTreeResult> {
	const { vault } = app;
	const parsed = parseFolderTree(definition);
	const effectiveRoots = applyRootFolderOption(parsed.roots, rootOptions);
	const entries = flattenTreeToEntries(effectiveRoots);

	const result: CreateTreeResult = {
		createdFolders: [],
		createdFiles: [],
		copiedFiles: [],
		existed: [],
		missingSources: [],
		skippedConflicts: [],
		failed: [],
	};

	// Track parent paths that failed or conflicted with a file so descendants are skipped cleanly
	const blockedPrefixes: string[] = [];

	const isBlockedByPrefix = (relPath: string): boolean =>
		blockedPrefixes.some((prefix) => relPath === prefix || relPath.startsWith(`${prefix}/`));

	for (const entry of entries) {
		if (isBlockedByPrefix(entry.path)) {
			result.skippedConflicts.push(entry.path);
			continue;
		}

		if (entry.kind === "folder") {
			const fullPath = joinVaultPath(targetFolder.path, entry.path);
			const existing = vault.getAbstractFileByPath(fullPath);

			if (existing instanceof TFolder) {
				result.existed.push(entry.path);
				continue;
			}

			if (existing instanceof TFile) {
				result.skippedConflicts.push(entry.path);
				blockedPrefixes.push(entry.path);
				continue;
			}

			try {
				await vault.createFolder(fullPath);
				result.createdFolders.push(entry.path);
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				if (message.toLowerCase().includes("already exists")) {
					result.existed.push(entry.path);
				} else {
					result.failed.push({ path: entry.path, error: message });
					blockedPrefixes.push(entry.path);
				}
			}
			continue;
		}

		if (entry.kind === "blank-file") {
			const fullPath = joinVaultPath(targetFolder.path, entry.path);
			const existing = vault.getAbstractFileByPath(fullPath);

			if (existing instanceof TFile) {
				result.existed.push(entry.path);
				continue;
			}

			if (existing instanceof TFolder) {
				result.skippedConflicts.push(entry.path);
				continue;
			}

			try {
				await vault.create(fullPath, "");
				result.createdFiles.push(entry.path);
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				if (message.toLowerCase().includes("already exists")) {
					result.existed.push(entry.path);
				} else {
					result.failed.push({ path: entry.path, error: message });
				}
			}
			continue;
		}

		// entry.kind === "copy-file"
		const sourcePath = entry.sourcePath ?? "";
		const sourceFile = resolveVaultSourceFile(app, sourcePath);

		if (!sourceFile) {
			result.missingSources.push({ path: entry.path, sourcePath });
			continue;
		}

		const finalFileName = resolveCopiedFileName(sourceFile.name, entry.alias);
		const validationError = validateEntryName(finalFileName, "file");
		if (validationError) {
			result.failed.push({ path: entry.path, error: validationError });
			continue;
		}

		const parentRel = getParentRelativePath(entry.path);
		const finalRelPath = parentRel ? `${parentRel}/${finalFileName}` : finalFileName;
		const fullPath = joinVaultPath(targetFolder.path, finalRelPath);
		const existing = vault.getAbstractFileByPath(fullPath);

		if (existing instanceof TFile) {
			result.existed.push(finalRelPath);
			continue;
		}

		if (existing instanceof TFolder) {
			result.skippedConflicts.push(finalRelPath);
			continue;
		}

		try {
			const data = await vault.readBinary(sourceFile);
			await vault.createBinary(fullPath, data);
			result.copiedFiles.push(finalRelPath);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			if (message.toLowerCase().includes("already exists")) {
				result.existed.push(finalRelPath);
			} else {
				result.failed.push({ path: finalRelPath, error: message });
			}
		}
	}

	return result;
}
