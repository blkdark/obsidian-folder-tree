import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import { resolveVaultSourceFile } from "./creator";
import type FolderTreePlugin from "./main";
import { VaultFileSuggestModal } from "./modal";
import { formatTreePreview, parseFolderTree } from "./parser";
import {
	DEFAULT_TEMPLATE_DEFINITION,
	type FolderTreeTemplate,
	type RootFolderMode,
} from "./types";

function generateId(): string {
	if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
		return crypto.randomUUID();
	}
	return `tpl-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

const SYNTAX_EXAMPLE = `carpetaA
- carpetaB
         -carpetaE
         -notas.md
         -[[Plantillas/Guia.pdf]]
         -[[Plantillas/Clase.md|Clase 01.md]]
- archivo: resumen.txt
- carpetaC`;

/**
 * Inserts a new line inside `textarea` respecting indentation at the cursor position.
 * Returns the selection range [start, end] to highlight after insertion, if requested.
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

	let insertText = "";
	let insertAt = lineEnd;

	if (currentLine.trim().length === 0) {
		// Replace empty current line directly
		insertAt = lineStart;
		insertText = `${currentIndent}${lineContent}`;
		const nextValue = value.slice(0, lineStart) + insertText + value.slice(lineEnd);
		textarea.value = nextValue;
		const start = lineStart;
		if (highlightSubstring) {
			const idx = insertText.indexOf(highlightSubstring);
			if (idx >= 0) {
				textarea.selectionStart = start + idx;
				textarea.selectionEnd = start + idx + highlightSubstring.length;
				textarea.focus();
				return;
			}
		}
		textarea.selectionStart = textarea.selectionEnd = start + insertText.length;
		textarea.focus();
		return;
	}

	// If current line looks like a folder (not a file/link), indent the inserted file one level inside
	const isCurrentFile =
		/\[\[.+?\]\]/.test(currentLine) ||
		/^[ \t]*[-*+]?[ \t]*(?:archivo|file)\s*:/i.test(currentLine);
	const prefix = isCurrentFile ? currentIndent : `${currentIndent}  `;
	insertText = `\n${prefix}${lineContent}`;

	const nextValue = value.slice(0, insertAt) + insertText + value.slice(insertAt);
	textarea.value = nextValue;

	if (highlightSubstring) {
		const idx = insertText.indexOf(highlightSubstring);
		if (idx >= 0) {
			textarea.selectionStart = insertAt + idx;
			textarea.selectionEnd = insertAt + idx + highlightSubstring.length;
			textarea.focus();
			return;
		}
	}

	textarea.selectionStart = textarea.selectionEnd = insertAt + insertText.length;
	textarea.focus();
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

		containerEl.createEl("h2", { text: "Plantillas de árbol de carpetas" });

		const intro = containerEl.createDiv({ cls: "ftt-intro" });
		intro.createEl("p", {
			text: "Define plantillas con carpetas, archivos en blanco y copias de archivos existentes de tu vault (cualquier extensión). Al hacer clic derecho sobre una carpeta en el explorador podrás aplicar la plantilla.",
		});

		const exampleBox = intro.createEl("pre", { cls: "ftt-example" });
		exampleBox.setText(SYNTAX_EXAMPLE);

		const hints = intro.createEl("ul", { cls: "ftt-hints" });
		hints.createEl("li", {
			text: "Carpetas: escribe el nombre con sangría y guion opcional (- carpetaB o -carpetaE). Si un nombre termina en «/» siempre se trata como carpeta.",
		});
		hints.createEl("li", {
			text: "Archivos en blanco: escribe el nombre con extensión (notas.md, tabla.xlsx) o usa «archivo: nombre.ext» para cualquier extensión.",
		});
		hints.createEl("li", {
			text: "Copiar archivo del vault: usa «[[ruta/al/archivo.ext]]» o «[[ruta/archivo.ext|nuevo-nombre.ext]]» para renombrar la copia.",
		});

		new Setting(containerEl)
			.setName("Modo del menú contextual")
			.setDesc("Elige cómo seleccionar la plantilla al hacer clic derecho sobre una carpeta.")
			.addDropdown((dropdown) =>
				dropdown
					.addOption("submenu", "Submenú directo")
					.addOption("modal", "Buscador (ventana emergente)")
					.setValue(this.plugin.settings.menuMode)
					.onChange(async (value) => {
						this.plugin.settings.menuMode = value === "modal" ? "modal" : "submenu";
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("Plantillas")
			.setDesc("Crea, edita o elimina los árboles de carpetas disponibles.")
			.addButton((button) =>
				button
					.setButtonText("Agregar plantilla")
					.setCta()
					.onClick(async () => {
						const newTemplate: FolderTreeTemplate = {
							id: generateId(),
							name: `Nueva plantilla ${this.plugin.settings.templates.length + 1}`,
							definition: "carpetaA\n- carpetaB\n  - carpetaC",
							rootMode: "direct",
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
				text: "No tienes plantillas guardadas. Haz clic en «Agregar plantilla» para crear la primera.",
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

		// Header row: template name + badge + actions
		const header = card.createDiv({ cls: "ftt-card-header" });

		const nameInput = header.createEl("input", {
			cls: "ftt-name-input",
			type: "text",
			value: template.name,
			attr: {
				placeholder: "Nombre de la plantilla",
				"aria-label": "Nombre de la plantilla",
			},
		});

		const countBadge = header.createSpan({ cls: "ftt-count-badge" });

		const actions = header.createDiv({ cls: "ftt-card-actions" });

		const duplicateBtn = actions.createEl("button", {
			cls: "ftt-btn",
			text: "Duplicar",
			attr: { type: "button", title: "Duplicar plantilla" },
		});

		const deleteBtn = actions.createEl("button", {
			cls: "ftt-btn mod-warning",
			text: "Eliminar",
			attr: { type: "button", title: "Eliminar plantilla" },
		});

		// Root folder behavior option row
		const optionsRow = card.createDiv({ cls: "ftt-options-row" });
		optionsRow.createEl("label", {
			cls: "ftt-option-label",
			text: "Carpeta inicial:",
		});

		const rootModeSelect = optionsRow.createEl("select", {
			cls: "dropdown ftt-root-select",
			attr: { "aria-label": "Comportamiento de la carpeta inicial" },
		});

		const modeOptions: Array<{ value: RootFolderMode; label: string }> = [
			{ value: "direct", label: "Directo en la carpeta seleccionada (sin preguntar)" },
			{ value: "prompt-rename-root", label: "Preguntar nombre (reemplazar carpeta raíz)" },
			{ value: "prompt-wrap", label: "Preguntar nombre (crear carpeta inicial alrededor)" },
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

		// Body: editor + live preview
		const body = card.createDiv({ cls: "ftt-card-body" });

		const editorCol = body.createDiv({ cls: "ftt-col" });
		const editorHeader = editorCol.createDiv({ cls: "ftt-col-header" });
		editorHeader.createDiv({ cls: "ftt-col-label", text: "Definición" });

		const insertBar = editorHeader.createDiv({ cls: "ftt-insert-bar" });
		const addVaultFileBtn = insertBar.createEl("button", {
			cls: "ftt-mini-btn",
			text: "+ Archivo del vault",
			attr: {
				type: "button",
				title: "Elegir un archivo existente del vault para copiarlo en la plantilla",
			},
		});
		const addBlankFileBtn = insertBar.createEl("button", {
			cls: "ftt-mini-btn",
			text: "+ Archivo en blanco",
			attr: {
				type: "button",
				title: "Insertar un archivo en blanco con el nombre y extensión que indiques",
			},
		});

		const textarea = editorCol.createEl("textarea", {
			cls: "ftt-tree-input",
			attr: {
				rows: "8",
				spellcheck: "false",
				placeholder: DEFAULT_TEMPLATE_DEFINITION,
				"aria-label": "Definición del árbol de carpetas",
			},
		});
		textarea.value = template.definition;

		const previewCol = body.createDiv({ cls: "ftt-col" });
		const previewHeader = previewCol.createDiv({ cls: "ftt-col-header" });
		previewHeader.createDiv({ cls: "ftt-col-label", text: "Vista previa" });

		const previewEl = previewCol.createEl("pre", { cls: "ftt-preview" });
		const warningsEl = card.createDiv({ cls: "ftt-warnings" });

		const sourceExists = (sourcePath: string): boolean =>
			resolveVaultSourceFile(this.app, sourcePath) !== null;

		const updatePreview = (definition: string) => {
			const parsed = parseFolderTree(definition);

			const badgeParts: string[] = [];
			if (parsed.folderCount > 0 || parsed.fileCount === 0) {
				badgeParts.push(
					`${parsed.folderCount} ${parsed.folderCount === 1 ? "carpeta" : "carpetas"}`
				);
			}
			if (parsed.fileCount > 0) {
				badgeParts.push(
					`${parsed.fileCount} ${parsed.fileCount === 1 ? "archivo" : "archivos"}`
				);
			}
			countBadge.setText(badgeParts.join(" · "));

			if (parsed.roots.length === 0) {
				previewEl.setText("(vacío)");
				previewEl.addClass("is-empty");
			} else {
				previewEl.setText(formatTreePreview(parsed.roots, { sourceExists }));
				previewEl.removeClass("is-empty");
			}

			warningsEl.empty();
			const allWarnings = [...parsed.warnings];

			for (const entry of parsed.entries) {
				if (entry.kind === "copy-file" && entry.sourcePath) {
					if (!sourceExists(entry.sourcePath)) {
						allWarnings.push({
							lineNumber: entry.lineNumber,
							message: `No se encontró el archivo del vault "${entry.sourcePath}".`,
						});
					}
				}
			}

			allWarnings.sort((a, b) => a.lineNumber - b.lineNumber);

			for (const warning of allWarnings) {
				warningsEl.createDiv({
					cls: "ftt-warning-item",
					text: `Línea ${warning.lineNumber}: ${warning.message}`,
				});
			}
		};

		updatePreview(template.definition);

		const persistDefinition = async () => {
			template.definition = textarea.value;
			updatePreview(template.definition);
			await this.plugin.saveSettings();
		};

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

		addVaultFileBtn.addEventListener("click", () => {
			new VaultFileSuggestModal(this.app, (file) => {
				insertLineAtCursor(textarea, `- [[${file.path}]]`);
				void persistDefinition();
			}).open();
		});

		addBlankFileBtn.addEventListener("click", () => {
			insertLineAtCursor(textarea, "- archivo: nuevo.md", "nuevo.md");
			void persistDefinition();
		});

		// Insert spaces on Tab so users can easily indent inside the textarea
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
			void persistDefinition();
		});

		textarea.addEventListener("input", () => {
			void persistDefinition();
		});

		duplicateBtn.addEventListener("click", async () => {
			const copy: FolderTreeTemplate = {
				id: generateId(),
				name: `${template.name || "Plantilla"} (copia)`,
				definition: template.definition,
				rootMode: template.rootMode,
			};
			this.plugin.settings.templates.splice(index + 1, 0, copy);
			await this.plugin.saveSettings();
			this.display();
		});

		deleteBtn.addEventListener("click", async () => {
			const removedName = template.name || "(Sin nombre)";
			this.plugin.settings.templates.splice(index, 1);
			await this.plugin.saveSettings();
			this.display();
			new Notice(`Plantilla "${removedName}" eliminada.`);
		});
	}
}
