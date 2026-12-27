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
			.setDesc("Use the buttons to build your folder tree and switch to Preview to inspect it.")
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

		let editorMode: EditorMode = template.editorMode === "preview" ? "preview" : "visual";
		const visualNodes: VisualNode[] = toVisualNodes(parseFolderTree(template.definition).roots);
		let pendingFocusNodeId: string | null = null;
		let selectedSourceNodeId: string | null = null;

		const sourceExists = (sourcePath: string): boolean =>
			resolveVaultSourceFile(this.app, sourcePath) !== null;

		// Header row: name + badge + mode toggle (Visual | Preview) + duplicate/delete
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

		// Main editor container (switches between Visual and Preview)
		const editorContainer = card.createDiv({ cls: "ftt-editor-container" });
		const warningsEl = card.createDiv({ cls: "ftt-warnings" });

		const updateModeButtons = () => {
			visualModeBtn.toggleClass("is-active", editorMode === "visual");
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
				selectedSourceNodeId = null;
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
				selectedSourceNodeId = null;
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
					selectedSourceNodeId = node.id;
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

			const toggleSourcePanel = (nodeId: string, showIfClosed?: boolean) => {
				if (showIfClosed) {
					if (selectedSourceNodeId === nodeId) {
						return;
					}
					selectedSourceNodeId = nodeId;
				} else {
					selectedSourceNodeId = selectedSourceNodeId === nodeId ? null : nodeId;
				}
				renderVisualEditor();
			};

			const openSourcePickerForNode = (node: VisualNode) => {
				new VaultFileSuggestModal(this.app, (file) => {
					const prevBase = getPathBasename(node.sourcePath ?? "");
					node.sourcePath = file.path;
					if (!node.name.trim() || node.name.trim() === prevBase) {
						node.name = file.name;
						node.alias = undefined;
					}
					selectedSourceNodeId = node.id;
					persistVisualNodes();
					renderVisualEditor();
				}).open();
			};

			const renderNodeList = (
				list: VisualNode[],
				parentContainer: HTMLElement,
				depth: number,
				parentInfo: { list: VisualNode[]; index: number } | null
			) => {
				list.forEach((node, idx) => {
					const itemEl = parentContainer.createDiv({ cls: "ftt-tree-item" });
					const isSourceOpen =
						node.kind === "copy-file" && selectedSourceNodeId === node.id;
					const rowEl = itemEl.createDiv({
						cls: `ftt-tree-row is-${node.kind}${isSourceOpen ? " is-selected" : ""}`,
					});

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

					const src = node.sourcePath ?? "";
					const isSourceMissing =
						node.kind === "copy-file" && (src.length === 0 || !sourceExists(src));

					// Node type icon (for copy-file, clicking toggles the source drawer)
					if (node.kind === "copy-file") {
						const iconBtn = rowEl.createEl("button", {
							cls: `ftt-icon-btn ftt-node-icon-btn${isSourceMissing ? " is-missing" : ""}`,
							attr: {
								type: "button",
								title: isSourceMissing
									? "Source file not found — click to choose a file"
									: "Click to view or change source file",
								"aria-label": "View or change source file",
							},
						});
						setIcon(iconBtn, isSourceMissing ? "alert-triangle" : "copy");
						iconBtn.addEventListener("click", () => {
							toggleSourcePanel(node.id);
						});
					} else {
						const iconEl = rowEl.createSpan({ cls: `ftt-node-icon is-${node.kind}` });
						setIcon(iconEl, node.kind === "folder" ? "folder" : "file");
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
									: getPathBasename(src) || "Copy name",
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
							const dest = node.name.trim() || getPathBasename(src);
							inputEl.toggleClass(
								"is-invalid",
								isSourceMissing || validateEntryName(dest, "file") !== null
							);
						}
					};

					updateInputValidation();

					inputEl.addEventListener("input", () => {
						node.name = inputEl.value;
						if (node.kind === "copy-file") {
							const clean = inputEl.value.trim();
							const base = getPathBasename(src);
							node.alias = clean && clean !== base ? clean : undefined;
						}
						updateInputValidation();
						persistVisualNodes();
					});

					// Clicking/focusing a copied file reveals its source selector right underneath
					if (node.kind === "copy-file") {
						inputEl.addEventListener("focus", () => {
							if (selectedSourceNodeId !== node.id) {
								pendingFocusNodeId = node.id;
								toggleSourcePanel(node.id, true);
							}
						});
					}

					if (node.kind === "blank-file") {
						rowEl.createSpan({ cls: "ftt-node-tag", text: "Blank" });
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
								selectedSourceNodeId = null;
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
								selectedSourceNodeId = null;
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
									selectedSourceNodeId = child.id;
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
							if (selectedSourceNodeId === node.id) {
								selectedSourceNodeId = null;
							}
							list.splice(idx, 1);
							persistVisualNodes();
							renderVisualEditor();
						},
						"ftt-delete-btn"
					);

					// Expandable Source drawer shown ONLY when this copied file is clicked/selected
					if (isSourceOpen) {
						const sourcePanel = itemEl.createDiv({ cls: "ftt-source-panel" });
						const sourceLabel = sourcePanel.createDiv({
							cls: `ftt-source-path${isSourceMissing ? " is-missing" : ""}`,
							text: isSourceMissing
								? `Source not found: ${src || "(none)"}`
								: `Source: ${src}`,
						});
						sourceLabel.setAttr("title", src);

						const chooseBtn = sourcePanel.createEl("button", {
							cls: "ftt-mini-btn",
							text: src ? "Change file..." : "Choose file...",
							attr: { type: "button" },
						});
						chooseBtn.addEventListener("click", () => {
							openSourcePickerForNode(node);
						});
					}

					if (pendingFocusNodeId === node.id) {
						pendingFocusNodeId = null;
						window.setTimeout(() => {
							inputEl.focus();
							if (node.kind !== "copy-file") {
								inputEl.select();
							}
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
				messages.push(warning.message);
			}
			renderWarningsList(messages);
		};

		const renderActiveEditor = () => {
			updateModeButtons();
			if (editorMode === "visual") {
				renderVisualEditor();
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
			void this.plugin.saveSettings();
			renderActiveEditor();
		});

		previewModeBtn.addEventListener("click", () => {
			if (editorMode === "preview") {
				return;
			}
			template.definition = serializeTreeToDefinition(toTreeNodes(visualNodes));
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
