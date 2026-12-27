import { App, Notice, PluginSettingTab, setIcon, Setting } from "obsidian";
import { resolveVaultSourceFile } from "./creator";
import type FolderTreePlugin from "./main";
import { VaultFileSuggestModal } from "./modal";
import {
	formatTreePreview,
	getPathBasename,
	parseFolderTree,
	serializeTreeToDefinition,
	validateEntryName,
} from "./parser";
import {
	DEFAULT_TEMPLATE_DEFINITION,
	type EditorMode,
	type FolderTreeTemplate,
	type RootFolderMode,
	type TreeNode,
} from "./types";

interface VisualNode {
	id: string;
	kind: TreeNode["kind"];
	name: string;
	sourcePath?: string;
	alias?: string;
	children: VisualNode[];
	collapsed: boolean;
}

function generateId(prefix = "id"): string {
	if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
		return crypto.randomUUID();
	}
	return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function toVisualNodes(nodes: TreeNode[]): VisualNode[] {
	return nodes.map((node) => ({
		id: generateId("node"),
		kind: node.kind,
		name: node.name,
		sourcePath: node.sourcePath,
		alias: node.alias,
		children: toVisualNodes(node.children),
		collapsed: false,
	}));
}

function toTreeNodes(nodes: VisualNode[]): TreeNode[] {
	return nodes.map((node, index) => ({
		kind: node.kind,
		name: node.name,
		sourcePath: node.sourcePath,
		alias: node.alias,
		children: toTreeNodes(node.children),
		lineNumber: index + 1,
	}));
}

function countVisualNodes(nodes: VisualNode[]): { folders: number; files: number } {
	let folders = 0;
	let files = 0;
	for (const node of nodes) {
		if (node.kind === "folder") {
			folders += 1;
			const sub = countVisualNodes(node.children);
			folders += sub.folders;
			files += sub.files;
		} else {
			files += 1;
		}
	}
	return { folders, files };
}

function collectVisualWarnings(
	nodes: VisualNode[],
	sourceExists: (sourcePath: string) => boolean
): string[] {
	const warnings: string[] = [];

	const walk = (list: VisualNode[]) => {
		const seenFolders = new Set<string>();
		const seenFiles = new Set<string>();

		for (const node of list) {
			const cleanName = node.name.trim();
			if (node.kind === "folder") {
				const err = validateEntryName(cleanName, "folder");
				if (err) {
					warnings.push(err);
				} else if (seenFolders.has(cleanName)) {
					warnings.push(`Duplicate folder "${cleanName}" at the same level.`);
				} else {
					seenFolders.add(cleanName);
				}
				walk(node.children);
			} else if (node.kind === "blank-file") {
				const err = validateEntryName(cleanName, "file");
				if (err) {
					warnings.push(err);
				} else if (seenFiles.has(cleanName)) {
					warnings.push(`Duplicate file "${cleanName}" at the same level.`);
				} else {
					seenFiles.add(cleanName);
				}
			} else {
				const source = (node.sourcePath ?? "").trim();
				if (!source) {
					warnings.push("A vault file entry has no source file selected.");
				} else if (!sourceExists(source)) {
					warnings.push(`Vault file not found: "${source}".`);
				}
				const destName = cleanName || getPathBasename(source);
				if (destName) {
					const err = validateEntryName(destName, "file");
					if (err) {
						warnings.push(err);
					} else if (seenFiles.has(destName)) {
						warnings.push(`Duplicate file "${destName}" at the same level.`);
					} else {
						seenFiles.add(destName);
					}
				}
			}
		}
	};

	walk(nodes);
	return warnings;
}

function formatCountsBadge(folders: number, files: number): string {
	const parts: string[] = [];
	if (folders > 0 || files === 0) {
		parts.push(`${folders} ${folders === 1 ? "folder" : "folders"}`);
	}
	if (files > 0) {
		parts.push(`${files} ${files === 1 ? "file" : "files"}`);
	}
	return parts.join(" · ");
}

/**
 * Inserts a new line inside `textarea` respecting indentation at the cursor position.
 */
function insertLineAtCursor(
	textarea: HTMLTextAreaElement,
	lineContent: string,
	highlightSubstring?: string
): void {
	const value = textarea.value;
	const cursorPos = textarea.selectionStart ?? value.length;
	const lineStart = value.lastIndexOf("\n", cursorPos - 1) + 1;
	const lineEndIdx = value.indexOf("\n", cursorPos);
	const lineEnd = lineEndIdx === -1 ? value.length : lineEndIdx;
	const currentLine = value.slice(lineStart, lineEnd);

	const indentMatch = currentLine.match(/^([ \t]*)/);
	const currentIndent = indentMatch ? indentMatch[1] : "";

	if (currentLine.trim().length === 0) {
		const insertText = `${currentIndent}${lineContent}`;
		textarea.value = value.slice(0, lineStart) + insertText + value.slice(lineEnd);
		if (highlightSubstring) {
			const idx = insertText.indexOf(highlightSubstring);
			if (idx >= 0) {
				textarea.selectionStart = lineStart + idx;
				textarea.selectionEnd = lineStart + idx + highlightSubstring.length;
				textarea.focus();
				return;
			}
		}
		textarea.selectionStart = textarea.selectionEnd = lineStart + insertText.length;
		textarea.focus();
		return;
	}

	const isCurrentFile =
		/\[\[.+?\]\]/.test(currentLine) ||
		/^[ \t]*[-*+]?[ \t]*(?:file|archivo)\s*:/i.test(currentLine);
	const prefix = isCurrentFile ? currentIndent : `${currentIndent}  `;
	const insertText = `\n${prefix}${lineContent}`;
	textarea.value = value.slice(0, lineEnd) + insertText + value.slice(lineEnd);

	if (highlightSubstring) {
		const idx = insertText.indexOf(highlightSubstring);
		if (idx >= 0) {
			textarea.selectionStart = lineEnd + idx;
			textarea.selectionEnd = lineEnd + idx + highlightSubstring.length;
			textarea.focus();
			return;
		}
	}

	textarea.selectionStart = textarea.selectionEnd = lineEnd + insertText.length;
	textarea.focus();
}

const TEXT_SYNTAX_EXAMPLE = `FolderA
  - FolderB
    - FolderE
    - notes.md
    - [[Templates/Guide.pdf]]
    - [[Templates/Class.md|Class 01.md]]
  - file: summary.txt
  - FolderC`;

export class FolderTreeSettingTab extends PluginSettingTab {
	plugin: FolderTreePlugin;

	constructor(app: App, plugin: FolderTreePlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		containerEl.addClass("ftt-settings");

		containerEl.createEl("h2", { text: "Folder Tree Templates" });

		const intro = containerEl.createDiv({ cls: "ftt-intro" });
		intro.createEl("p", {
			text: "Build reusable templates with folders, blank files, and copies of existing vault files (any extension). Right-click any folder in the file explorer to create the template inside it.",
		});

		new Setting(containerEl)
			.setName("Context menu mode")
			.setDesc("Choose how to pick a template when right-clicking a folder.")
			.addDropdown((dropdown) =>
				dropdown
					.addOption("submenu", "Direct submenu")
					.addOption("modal", "Search picker (modal)")
					.setValue(this.plugin.settings.menuMode)
					.onChange(async (value) => {
						this.plugin.settings.menuMode = value === "modal" ? "modal" : "submenu";
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("Templates")
			.setDesc("Use the visual builder buttons or switch any template to Text mode.")
			.addButton((button) =>
				button
					.setButtonText("Add template")
					.setCta()
					.onClick(async () => {
						const newTemplate: FolderTreeTemplate = {
							id: generateId("tpl"),
							name: `New template ${this.plugin.settings.templates.length + 1}`,
							definition: "FolderA\n  - FolderB\n    - FolderC",
							rootMode: "direct",
							editorMode: "visual",
						};
						this.plugin.settings.templates.push(newTemplate);
						await this.plugin.saveSettings();
						this.display();
					})
			);

		const listEl = containerEl.createDiv({ cls: "ftt-template-list" });

		if (this.plugin.settings.templates.length === 0) {
			listEl.createDiv({
				cls: "ftt-empty",
				text: 'No templates yet. Click "Add template" to create your first one.',
			});
			return;
		}

		this.plugin.settings.templates.forEach((template, index) => {
			this.renderTemplateCard(listEl, template, index);
		});
	}

	private renderTemplateCard(
		parentEl: HTMLElement,
		template: FolderTreeTemplate,
		index: number
	): void {
		const card = parentEl.createDiv({ cls: "ftt-template-card" });

		let editorMode: EditorMode =
			template.editorMode === "text" || template.editorMode === "preview"
				? template.editorMode
				: "visual";
		let visualNodes: VisualNode[] = toVisualNodes(parseFolderTree(template.definition).roots);
		let pendingFocusNodeId: string | null = null;

		const sourceExists = (sourcePath: string): boolean =>
			resolveVaultSourceFile(this.app, sourcePath) !== null;

		// Header row: name + badge + mode toggle + duplicate/delete
		const header = card.createDiv({ cls: "ftt-card-header" });

		const nameInput = header.createEl("input", {
			cls: "ftt-name-input",
			type: "text",
			value: template.name,
			attr: {
				placeholder: "Template name",
				"aria-label": "Template name",
			},
		});

		const countBadge = header.createSpan({ cls: "ftt-count-badge" });

		const modeSwitch = header.createDiv({ cls: "ftt-mode-switch" });
		const visualModeBtn = modeSwitch.createEl("button", {
			cls: "ftt-mode-btn",
			text: "Visual",
			attr: { type: "button", title: "Edit using buttons" },
		});
		const textModeBtn = modeSwitch.createEl("button", {
			cls: "ftt-mode-btn",
			text: "Text",
			attr: { type: "button", title: "Edit as indented text" },
		});
		const previewModeBtn = modeSwitch.createEl("button", {
			cls: "ftt-mode-btn",
			text: "Preview",
			attr: { type: "button", title: "View classic text tree preview" },
		});

		const actions = header.createDiv({ cls: "ftt-card-actions" });

		const duplicateBtn = actions.createEl("button", {
			cls: "ftt-btn",
			text: "Duplicate",
			attr: { type: "button", title: "Duplicate template" },
		});

		const deleteBtn = actions.createEl("button", {
			cls: "ftt-btn mod-warning",
			text: "Delete",
			attr: { type: "button", title: "Delete template" },
		});

		// Root folder behavior option row
		const optionsRow = card.createDiv({ cls: "ftt-options-row" });
		optionsRow.createEl("label", {
			cls: "ftt-option-label",
			text: "Initial folder:",
		});

		const rootModeSelect = optionsRow.createEl("select", {
			cls: "dropdown ftt-root-select",
			attr: { "aria-label": "Initial folder behavior" },
		});

		const modeOptions: Array<{ value: RootFolderMode; label: string }> = [
			{ value: "direct", label: "Directly in selected folder (no prompt)" },
			{ value: "prompt-rename-root", label: "Ask for name (replace root folder)" },
			{ value: "prompt-wrap", label: "Ask for name (wrap template in new folder)" },
		];

		for (const opt of modeOptions) {
			const optionEl = rootModeSelect.createEl("option", {
				text: opt.label,
				value: opt.value,
			});
			if (template.rootMode === opt.value) {
				optionEl.selected = true;
			}
		}

		// Main editor container (switches between Visual and Text)
		const editorContainer = card.createDiv({ cls: "ftt-editor-container" });
		const warningsEl = card.createDiv({ cls: "ftt-warnings" });

		const updateModeButtons = () => {
			visualModeBtn.toggleClass("is-active", editorMode === "visual");
			textModeBtn.toggleClass("is-active", editorMode === "text");
			previewModeBtn.toggleClass("is-active", editorMode === "preview");
		};

		const renderWarningsList = (messages: string[]) => {
			warningsEl.empty();
			for (const msg of messages) {
				warningsEl.createDiv({ cls: "ftt-warning-item", text: msg });
			}
		};

		const updateVisualMeta = () => {
			const counts = countVisualNodes(visualNodes);
			countBadge.setText(formatCountsBadge(counts.folders, counts.files));
			const warnings = collectVisualWarnings(visualNodes, sourceExists);
			renderWarningsList(warnings);
		};

		const persistVisualNodes = () => {
			template.definition = serializeTreeToDefinition(toTreeNodes(visualNodes));
			updateVisualMeta();
			void this.plugin.saveSettings();
		};

		const createIconButton = (
			parent: HTMLElement,
			icon: string,
			title: string,
			onClick: () => void,
			extraClass = ""
		): HTMLButtonElement => {
			const btn = parent.createEl("button", {
				cls: `ftt-icon-btn ${extraClass}`.trim(),
				attr: { type: "button", title, "aria-label": title },
			});
			setIcon(btn, icon);
			btn.addEventListener("click", onClick);
			return btn;
		};

		const renderVisualEditor = () => {
			editorContainer.empty();

			const toolbar = editorContainer.createDiv({ cls: "ftt-visual-toolbar" });

			const addRootFolderBtn = toolbar.createEl("button", {
				cls: "ftt-toolbar-btn",
				attr: { type: "button" },
			});
			setIcon(addRootFolderBtn.createSpan({ cls: "ftt-btn-icon" }), "folder-plus");
			addRootFolderBtn.createSpan({ text: "Add folder" });
			addRootFolderBtn.addEventListener("click", () => {
				const node: VisualNode = {
					id: generateId("node"),
					kind: "folder",
					name: "New folder",
					children: [],
					collapsed: false,
				};
				visualNodes.push(node);
				pendingFocusNodeId = node.id;
				persistVisualNodes();
				renderVisualEditor();
			});

			const addRootBlankBtn = toolbar.createEl("button", {
				cls: "ftt-toolbar-btn",
				attr: { type: "button" },
			});
			setIcon(addRootBlankBtn.createSpan({ cls: "ftt-btn-icon" }), "file-plus");
			addRootBlankBtn.createSpan({ text: "Add blank file" });
			addRootBlankBtn.addEventListener("click", () => {
				const node: VisualNode = {
					id: generateId("node"),
					kind: "blank-file",
					name: "new-file.md",
					children: [],
					collapsed: false,
				};
				visualNodes.push(node);
				pendingFocusNodeId = node.id;
				persistVisualNodes();
				renderVisualEditor();
			});

			const addRootVaultBtn = toolbar.createEl("button", {
				cls: "ftt-toolbar-btn",
				attr: { type: "button" },
			});
			setIcon(addRootVaultBtn.createSpan({ cls: "ftt-btn-icon" }), "paperclip");
			addRootVaultBtn.createSpan({ text: "Add vault file" });
			addRootVaultBtn.addEventListener("click", () => {
				new VaultFileSuggestModal(this.app, (file) => {
					const node: VisualNode = {
						id: generateId("node"),
						kind: "copy-file",
						name: file.name,
						sourcePath: file.path,
						children: [],
						collapsed: false,
					};
					visualNodes.push(node);
					persistVisualNodes();
					renderVisualEditor();
				}).open();
			});

			const treeEl = editorContainer.createDiv({ cls: "ftt-visual-tree" });

			if (visualNodes.length === 0) {
				treeEl.createDiv({
					cls: "ftt-visual-empty",
					text: "Empty template. Use the buttons above to add folders or files.",
				});
				updateVisualMeta();
				return;
			}

			const renderNodeList = (
				list: VisualNode[],
				parentContainer: HTMLElement,
				depth: number,
				parentInfo: { list: VisualNode[]; index: number } | null
			) => {
				list.forEach((node, idx) => {
					const itemEl = parentContainer.createDiv({ cls: "ftt-tree-item" });
					const rowEl = itemEl.createDiv({ cls: `ftt-tree-row is-${node.kind}` });

					// Collapse toggle for folders with children
					if (node.kind === "folder" && node.children.length > 0) {
						createIconButton(
							rowEl,
							node.collapsed ? "chevron-right" : "chevron-down",
							node.collapsed ? "Expand folder" : "Collapse folder",
							() => {
								node.collapsed = !node.collapsed;
								renderVisualEditor();
							},
							"ftt-chevron-btn"
						);
					} else {
						rowEl.createSpan({ cls: "ftt-chevron-spacer" });
					}

					// Node type icon
					const iconEl = rowEl.createSpan({ cls: `ftt-node-icon is-${node.kind}` });
					if (node.kind === "folder") {
						setIcon(iconEl, "folder");
					} else if (node.kind === "blank-file") {
						setIcon(iconEl, "file");
					} else {
						setIcon(iconEl, "copy");
					}

					// Editable name input
					const inputEl = rowEl.createEl("input", {
						cls: "ftt-node-input",
						type: "text",
						value: node.name,
						attr: {
							placeholder:
								node.kind === "folder"
									? "Folder name"
									: node.kind === "blank-file"
									? "file.md"
									: getPathBasename(node.sourcePath ?? "") || "Copy name",
							"aria-label":
								node.kind === "folder"
									? "Folder name"
									: node.kind === "blank-file"
									? "Blank file name"
									: "Copied file name",
						},
					});

					const updateInputValidation = () => {
						if (node.kind === "folder") {
							inputEl.toggleClass(
								"is-invalid",
								validateEntryName(node.name, "folder") !== null
							);
						} else if (node.kind === "blank-file") {
							inputEl.toggleClass(
								"is-invalid",
								validateEntryName(node.name, "file") !== null
							);
						} else {
							const dest = node.name.trim() || getPathBasename(node.sourcePath ?? "");
							inputEl.toggleClass("is-invalid", validateEntryName(dest, "file") !== null);
						}
					};

					updateInputValidation();

					inputEl.addEventListener("input", () => {
						node.name = inputEl.value;
						if (node.kind === "copy-file") {
							const clean = inputEl.value.trim();
							const base = getPathBasename(node.sourcePath ?? "");
							node.alias = clean && clean !== base ? clean : undefined;
						}
						updateInputValidation();
						persistVisualNodes();
					});

					// Node kind metadata chip
					if (node.kind === "blank-file") {
						rowEl.createSpan({ cls: "ftt-node-tag", text: "Blank" });
					} else if (node.kind === "copy-file") {
						const src = node.sourcePath ?? "";
						const exists = src.length > 0 && sourceExists(src);
						const sourceChip = rowEl.createEl("button", {
							cls: `ftt-source-chip ${exists ? "" : "is-missing"}`.trim(),
							text: exists ? `← ${src}` : `⚠ ${src || "missing"}`,
							attr: {
								type: "button",
								title: exists
									? `Source: ${src} (click to change)`
									: `Not found in vault: ${src} (click to pick another file)`,
							},
						});
						sourceChip.addEventListener("click", () => {
							new VaultFileSuggestModal(this.app, (file) => {
								const prevBase = getPathBasename(node.sourcePath ?? "");
								node.sourcePath = file.path;
								if (!node.name.trim() || node.name.trim() === prevBase) {
									node.name = file.name;
									node.alias = undefined;
								}
								persistVisualNodes();
								renderVisualEditor();
							}).open();
						});
					}

					// Right-aligned row actions
					const rowActions = rowEl.createDiv({ cls: "ftt-row-actions" });

					if (node.kind === "folder") {
						createIconButton(
							rowActions,
							"folder-plus",
							"Add subfolder inside this folder",
							() => {
								node.collapsed = false;
								const child: VisualNode = {
									id: generateId("node"),
									kind: "folder",
									name: "New subfolder",
									children: [],
									collapsed: false,
								};
								node.children.push(child);
								pendingFocusNodeId = child.id;
								persistVisualNodes();
								renderVisualEditor();
							}
						);

						createIconButton(
							rowActions,
							"file-plus",
							"Add blank file inside this folder",
							() => {
								node.collapsed = false;
								const child: VisualNode = {
									id: generateId("node"),
									kind: "blank-file",
									name: "new-file.md",
									children: [],
									collapsed: false,
								};
								node.children.push(child);
								pendingFocusNodeId = child.id;
								persistVisualNodes();
								renderVisualEditor();
							}
						);

						createIconButton(
							rowActions,
							"paperclip",
							"Add copy of a vault file inside this folder",
							() => {
								new VaultFileSuggestModal(this.app, (file) => {
									node.collapsed = false;
									const child: VisualNode = {
										id: generateId("node"),
										kind: "copy-file",
										name: file.name,
										sourcePath: file.path,
										children: [],
										collapsed: false,
									};
									node.children.push(child);
									persistVisualNodes();
									renderVisualEditor();
								}).open();
							}
						);

						rowActions.createSpan({ cls: "ftt-actions-divider" });
					}

					const outdentBtn = createIconButton(
						rowActions,
						"arrow-left",
						parentInfo ? "Move out (left)" : "Already at root level",
						() => {
							if (parentInfo) {
								const [moved] = list.splice(idx, 1);
								parentInfo.list.splice(parentInfo.index + 1, 0, moved);
								persistVisualNodes();
								renderVisualEditor();
							}
						}
					);
					outdentBtn.disabled = !parentInfo;

					const prevSibling = idx > 0 ? list[idx - 1] : null;
					const canIndent = prevSibling !== null && prevSibling.kind === "folder";
					const indentBtn = createIconButton(
						rowActions,
						"arrow-right",
						canIndent
							? `Move inside "${prevSibling.name.trim() || "previous folder"}" (right)`
							: "Cannot move right (needs a folder directly above)",
						() => {
							if (prevSibling && prevSibling.kind === "folder") {
								const [moved] = list.splice(idx, 1);
								prevSibling.collapsed = false;
								prevSibling.children.push(moved);
								persistVisualNodes();
								renderVisualEditor();
							}
						}
					);
					indentBtn.disabled = !canIndent;

					const moveUpBtn = createIconButton(rowActions, "arrow-up", "Move up", () => {
						if (idx > 0) {
							[list[idx - 1], list[idx]] = [list[idx], list[idx - 1]];
							persistVisualNodes();
							renderVisualEditor();
						}
					});
					moveUpBtn.disabled = idx === 0;

					const moveDownBtn = createIconButton(rowActions, "arrow-down", "Move down", () => {
						if (idx < list.length - 1) {
							[list[idx + 1], list[idx]] = [list[idx], list[idx + 1]];
							persistVisualNodes();
							renderVisualEditor();
						}
					});
					moveDownBtn.disabled = idx === list.length - 1;

					createIconButton(
						rowActions,
						"trash-2",
						"Delete item",
						() => {
							list.splice(idx, 1);
							persistVisualNodes();
							renderVisualEditor();
						},
						"ftt-delete-btn"
					);

					if (pendingFocusNodeId === node.id) {
						pendingFocusNodeId = null;
						window.setTimeout(() => {
							inputEl.focus();
							inputEl.select();
						}, 0);
					}

					if (node.kind === "folder" && node.children.length > 0 && !node.collapsed) {
						const childrenEl = itemEl.createDiv({ cls: "ftt-tree-children" });
						renderNodeList(node.children, childrenEl, depth + 1, { list, index: idx });
					}
				});
			};

			renderNodeList(visualNodes, treeEl, 0, null);
			updateVisualMeta();
		};

		const renderTextEditor = () => {
			editorContainer.empty();

			const hintEl = editorContainer.createEl("p", {
				cls: "ftt-text-hint",
				text: 'Use indentation and dashes (-) for subfolders, "file: name.ext" for blank files, or "[[path/to/file.ext]]" to copy a vault file.',
			});
			hintEl.createEl("span", { text: " " });

			const body = editorContainer.createDiv({ cls: "ftt-card-body" });

			const editorCol = body.createDiv({ cls: "ftt-col" });
			const editorHeader = editorCol.createDiv({ cls: "ftt-col-header" });
			editorHeader.createDiv({ cls: "ftt-col-label", text: "Definition" });

			const insertBar = editorHeader.createDiv({ cls: "ftt-insert-bar" });
			const addVaultFileBtn = insertBar.createEl("button", {
				cls: "ftt-mini-btn",
				text: "+ Vault file",
				attr: {
					type: "button",
					title: "Pick an existing file from your vault to copy",
				},
			});
			const addBlankFileBtn = insertBar.createEl("button", {
				cls: "ftt-mini-btn",
				text: "+ Blank file",
				attr: {
					type: "button",
					title: "Insert a blank file entry",
				},
			});

			const textarea = editorCol.createEl("textarea", {
				cls: "ftt-tree-input",
				attr: {
					rows: "8",
					spellcheck: "false",
					placeholder: TEXT_SYNTAX_EXAMPLE,
					"aria-label": "Folder tree definition",
				},
			});
			textarea.value = template.definition;

			const previewCol = body.createDiv({ cls: "ftt-col" });
			const previewHeader = previewCol.createDiv({ cls: "ftt-col-header" });
			previewHeader.createDiv({ cls: "ftt-col-label", text: "Preview" });

			const previewEl = previewCol.createEl("pre", { cls: "ftt-preview" });

			const updateTextPreview = (definition: string) => {
				const parsed = parseFolderTree(definition);
				countBadge.setText(formatCountsBadge(parsed.folderCount, parsed.fileCount));

				if (parsed.roots.length === 0) {
					previewEl.setText("(empty)");
					previewEl.addClass("is-empty");
				} else {
					previewEl.setText(formatTreePreview(parsed.roots, { sourceExists }));
					previewEl.removeClass("is-empty");
				}

				const messages: string[] = [];
				const allWarnings = [...parsed.warnings];
				for (const entry of parsed.entries) {
					if (entry.kind === "copy-file" && entry.sourcePath) {
						if (!sourceExists(entry.sourcePath)) {
							allWarnings.push({
								lineNumber: entry.lineNumber,
								message: `Vault file not found: "${entry.sourcePath}".`,
							});
						}
					}
				}
				allWarnings.sort((a, b) => a.lineNumber - b.lineNumber);
				for (const warning of allWarnings) {
					messages.push(`Line ${warning.lineNumber}: ${warning.message}`);
				}
				renderWarningsList(messages);
			};

			const persistText = () => {
				template.definition = textarea.value;
				updateTextPreview(template.definition);
				void this.plugin.saveSettings();
			};

			addVaultFileBtn.addEventListener("click", () => {
				new VaultFileSuggestModal(this.app, (file) => {
					insertLineAtCursor(textarea, `- [[${file.path}]]`);
					persistText();
				}).open();
			});

			addBlankFileBtn.addEventListener("click", () => {
				insertLineAtCursor(textarea, "- file: new-file.md", "new-file.md");
				persistText();
			});

			textarea.addEventListener("keydown", (event: KeyboardEvent) => {
				if (event.key !== "Tab") {
					return;
				}
				event.preventDefault();
				const start = textarea.selectionStart;
				const end = textarea.selectionEnd;
				const indent = "  ";
				const value = textarea.value;
				textarea.value = value.slice(0, start) + indent + value.slice(end);
				textarea.selectionStart = textarea.selectionEnd = start + indent.length;
				persistText();
			});

			textarea.addEventListener("input", persistText);

			updateTextPreview(template.definition);
		};

		const renderPreviewTab = () => {
			editorContainer.empty();

			const parsed = parseFolderTree(template.definition);
			countBadge.setText(formatCountsBadge(parsed.folderCount, parsed.fileCount));

			const previewEl = editorContainer.createEl("pre", {
				cls: "ftt-preview ftt-preview-tab",
			});

			if (parsed.roots.length === 0) {
				previewEl.setText("(empty)");
				previewEl.addClass("is-empty");
			} else {
				previewEl.setText(formatTreePreview(parsed.roots, { sourceExists }));
				previewEl.removeClass("is-empty");
			}

			const messages: string[] = [];
			const allWarnings = [...parsed.warnings];
			for (const entry of parsed.entries) {
				if (entry.kind === "copy-file" && entry.sourcePath) {
					if (!sourceExists(entry.sourcePath)) {
						allWarnings.push({
							lineNumber: entry.lineNumber,
							message: `Vault file not found: "${entry.sourcePath}".`,
						});
					}
				}
			}
			allWarnings.sort((a, b) => a.lineNumber - b.lineNumber);
			for (const warning of allWarnings) {
				messages.push(`Line ${warning.lineNumber}: ${warning.message}`);
			}
			renderWarningsList(messages);
		};

		const renderActiveEditor = () => {
			updateModeButtons();
			if (editorMode === "visual") {
				renderVisualEditor();
			} else if (editorMode === "text") {
				renderTextEditor();
			} else {
				renderPreviewTab();
			}
		};

		visualModeBtn.addEventListener("click", () => {
			if (editorMode === "visual") {
				return;
			}
			editorMode = "visual";
			template.editorMode = "visual";
			visualNodes = toVisualNodes(parseFolderTree(template.definition).roots);
			void this.plugin.saveSettings();
			renderActiveEditor();
		});

		textModeBtn.addEventListener("click", () => {
			if (editorMode === "text") {
				return;
			}
			if (editorMode === "visual") {
				template.definition = serializeTreeToDefinition(toTreeNodes(visualNodes));
			}
			editorMode = "text";
			template.editorMode = "text";
			void this.plugin.saveSettings();
			renderActiveEditor();
		});

		previewModeBtn.addEventListener("click", () => {
			if (editorMode === "preview") {
				return;
			}
			if (editorMode === "visual") {
				template.definition = serializeTreeToDefinition(toTreeNodes(visualNodes));
			}
			editorMode = "preview";
			template.editorMode = "preview";
			void this.plugin.saveSettings();
			renderActiveEditor();
		});

		nameInput.addEventListener("input", async () => {
			template.name = nameInput.value;
			await this.plugin.saveSettings();
		});

		rootModeSelect.addEventListener("change", async () => {
			const val = rootModeSelect.value as RootFolderMode;
			template.rootMode =
				val === "prompt-rename-root" || val === "prompt-wrap" ? val : "direct";
			await this.plugin.saveSettings();
		});

		duplicateBtn.addEventListener("click", async () => {
			const copy: FolderTreeTemplate = {
				id: generateId("tpl"),
				name: `${template.name || "Template"} (copy)`,
				definition: template.definition || DEFAULT_TEMPLATE_DEFINITION,
				rootMode: template.rootMode,
				editorMode,
			};
			this.plugin.settings.templates.splice(index + 1, 0, copy);
			await this.plugin.saveSettings();
			this.display();
		});

		deleteBtn.addEventListener("click", async () => {
			const removedName = template.name || "(Untitled)";
			this.plugin.settings.templates.splice(index, 1);
			await this.plugin.saveSettings();
			this.display();
			new Notice(`Deleted template "${removedName}".`);
		});

		renderActiveEditor();
	}
}
