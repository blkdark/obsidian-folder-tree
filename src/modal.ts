import { App, FuzzySuggestModal, Modal, TFile, TFolder } from "obsidian";
import { parseFolderTree, validateEntryName } from "./parser";
import type { ApplyRootOptions, FolderTreeTemplate, RootFolderMode } from "./types";

function formatTemplateCounts(template: FolderTreeTemplate): string {
	const parsed = parseFolderTree(template.definition);
	const parts: string[] = [];
	if (parsed.folderCount > 0 || parsed.fileCount === 0) {
		parts.push(`${parsed.folderCount} ${parsed.folderCount === 1 ? "carpeta" : "carpetas"}`);
	}
	if (parsed.fileCount > 0) {
		parts.push(`${parsed.fileCount} ${parsed.fileCount === 1 ? "archivo" : "archivos"}`);
	}
	return parts.join(", ");
}

export class TemplateSuggestModal extends FuzzySuggestModal<FolderTreeTemplate> {
	private readonly templates: FolderTreeTemplate[];
	private readonly onSelect: (template: FolderTreeTemplate) => void;

	constructor(
		app: App,
		templates: FolderTreeTemplate[],
		onSelect: (template: FolderTreeTemplate) => void
	) {
		super(app);
		this.templates = templates;
		this.onSelect = onSelect;
		this.setPlaceholder("Selecciona una plantilla de árbol de carpetas...");
		this.setInstructions([
			{ command: "↑↓", purpose: "navegar" },
			{ command: "↵", purpose: "elegir plantilla" },
			{ command: "esc", purpose: "cancelar" },
		]);
	}

	getItems(): FolderTreeTemplate[] {
		return this.templates;
	}

	getItemText(template: FolderTreeTemplate): string {
		return template.name || "(Sin nombre)";
	}

	renderSuggestion(match: { item: FolderTreeTemplate }, el: HTMLElement): void {
		const template = match.item;
		const container = el.createDiv({ cls: "ftt-modal-item" });
		container.createSpan({
			cls: "ftt-modal-item-name",
			text: template.name || "(Sin nombre)",
		});
		container.createSpan({
			cls: "ftt-modal-item-meta",
			text: formatTemplateCounts(template),
		});
	}

	onChooseItem(template: FolderTreeTemplate): void {
		this.onSelect(template);
	}
}

export class VaultFileSuggestModal extends FuzzySuggestModal<TFile> {
	private readonly files: TFile[];
	private readonly onSelect: (file: TFile) => void;

	constructor(app: App, onSelect: (file: TFile) => void) {
		super(app);
		this.files = app.vault.getFiles().sort((a, b) => a.path.localeCompare(b.path));
		this.onSelect = onSelect;
		this.setPlaceholder("Busca cualquier archivo del vault (.md, .pdf, .xlsx, .png, ...)...");
		this.setInstructions([
			{ command: "↑↓", purpose: "navegar" },
			{ command: "↵", purpose: "insertar en la plantilla" },
			{ command: "esc", purpose: "cancelar" },
		]);
	}

	getItems(): TFile[] {
		return this.files;
	}

	getItemText(file: TFile): string {
		return file.path;
	}

	renderSuggestion(match: { item: TFile }, el: HTMLElement): void {
		const file = match.item;
		const container = el.createDiv({ cls: "ftt-modal-item" });
		const left = container.createDiv({ cls: "ftt-file-info" });
		left.createSpan({ cls: "ftt-modal-item-name", text: file.name });
		if (file.parent && file.parent.path !== "/") {
			left.createSpan({ cls: "ftt-file-path", text: file.parent.path });
		}
		container.createSpan({
			cls: "ftt-ext-badge",
			text: file.extension ? `.${file.extension.toLowerCase()}` : "archivo",
		});
	}

	onChooseItem(file: TFile): void {
		this.onSelect(file);
	}
}

interface RootFolderPromptParams {
	app: App;
	template: FolderTreeTemplate;
	targetFolder: TFolder;
	rootMode: Exclude<RootFolderMode, "direct">;
	onConfirm: (options: ApplyRootOptions) => void;
}

export class RootFolderPromptModal extends Modal {
	private readonly template: FolderTreeTemplate;
	private readonly targetFolder: TFolder;
	private readonly rootMode: Exclude<RootFolderMode, "direct">;
	private readonly onConfirm: (options: ApplyRootOptions) => void;
	private inputEl!: HTMLInputElement;
	private errorEl!: HTMLElement;
	private previewEl!: HTMLElement;
	private confirmBtn!: HTMLButtonElement;

	constructor(params: RootFolderPromptParams) {
		super(params.app);
		this.template = params.template;
		this.targetFolder = params.targetFolder;
		this.rootMode = params.rootMode;
		this.onConfirm = params.onConfirm;
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass("ftt-prompt-modal");

		const parsed = parseFolderTree(this.template.definition);
		const hasSingleFolderRoot =
			parsed.roots.length === 1 && parsed.roots[0].kind === "folder";
		const effectiveAction: "rename-root" | "wrap" =
			this.rootMode === "prompt-rename-root" && hasSingleFolderRoot
				? "rename-root"
				: "wrap";

		const templateLabel = this.template.name.trim() || "(Sin nombre)";
		contentEl.createEl("h3", { text: `Carpeta inicial para «${templateLabel}»` });

		const descText =
			effectiveAction === "rename-root"
				? `Escribe el nombre para reemplazar la carpeta raíz «${parsed.roots[0].name}», o crea el árbol directamente en la carpeta seleccionada.`
				: "Escribe el nombre de la nueva carpeta inicial que contendrá toda la plantilla, o créala directamente en la carpeta seleccionada.";

		contentEl.createEl("p", {
			cls: "ftt-prompt-desc",
			text: descText,
		});

		const field = contentEl.createDiv({ cls: "ftt-prompt-field" });
		field.createEl("label", {
			cls: "ftt-col-label",
			text: "Nombre de la carpeta inicial",
		});

		this.inputEl = field.createEl("input", {
			cls: "ftt-prompt-input",
			type: "text",
			attr: {
				placeholder: hasSingleFolderRoot ? parsed.roots[0].name : "Nombre de la carpeta",
			},
		});

		if (effectiveAction === "rename-root") {
			this.inputEl.value = parsed.roots[0].name;
		}

		this.errorEl = contentEl.createDiv({ cls: "ftt-warning-item" });
		this.previewEl = contentEl.createDiv({ cls: "ftt-prompt-preview" });

		const buttons = contentEl.createDiv({ cls: "ftt-prompt-buttons" });

		const directBtn = buttons.createEl("button", {
			text: "Crear directo aquí",
			attr: { type: "button" },
		});

		const cancelBtn = buttons.createEl("button", {
			text: "Cancelar",
			attr: { type: "button" },
		});

		this.confirmBtn = buttons.createEl("button", {
			cls: "mod-cta",
			text: "Crear",
			attr: { type: "button" },
		});

		const basePath =
			this.targetFolder.path === "/" ? "" : `${this.targetFolder.path}/`;

		const refreshState = () => {
			const value = this.inputEl.value.trim();
			if (!value) {
				this.errorEl.setText("");
				this.previewEl.setText(`Se creará en: ${basePath}<nombre>/`);
				this.confirmBtn.disabled = true;
				return;
			}
			const error = validateEntryName(value, "folder");
			if (error) {
				this.errorEl.setText(error);
				this.previewEl.setText("");
				this.confirmBtn.disabled = true;
				return;
			}
			this.errorEl.setText("");
			this.previewEl.setText(`Se creará en: ${basePath}${value}/`);
			this.confirmBtn.disabled = false;
		};

		const submit = () => {
			const value = this.inputEl.value.trim();
			const error = validateEntryName(value, "folder");
			if (error) {
				this.errorEl.setText(error);
				this.inputEl.focus();
				return;
			}
			this.close();
			this.onConfirm({ mode: effectiveAction, rootName: value });
		};

		this.inputEl.addEventListener("input", refreshState);
		this.inputEl.addEventListener("keydown", (event: KeyboardEvent) => {
			if (event.key === "Enter") {
				event.preventDefault();
				if (!this.confirmBtn.disabled) {
					submit();
				}
			}
		});

		this.confirmBtn.addEventListener("click", submit);

		directBtn.addEventListener("click", () => {
			this.close();
			this.onConfirm({ mode: "direct" });
		});

		cancelBtn.addEventListener("click", () => this.close());

		refreshState();
		window.setTimeout(() => {
			this.inputEl.focus();
			this.inputEl.select();
		}, 10);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
