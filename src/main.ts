import { Menu, MenuItem, Notice, Plugin, TAbstractFile, TFolder } from "obsidian";
import { createFolderTreeInFolder } from "./creator";
import { RootFolderPromptModal, TemplateSuggestModal } from "./modal";
import { parseFolderTree } from "./parser";
import { FolderTreeSettingTab } from "./settings";
import {
	DEFAULT_SETTINGS,
	type ApplyRootOptions,
	type FolderTreeSettings,
	type FolderTreeTemplate,
	type RootFolderMode,
} from "./types";

const MAX_INLINE_SUBMENU_ITEMS = 15;

function normalizeRootMode(value: unknown): RootFolderMode {
	if (value === "prompt-rename-root" || value === "prompt-wrap") {
		return value;
	}
	return "direct";
}

export default class FolderTreePlugin extends Plugin {
	settings: FolderTreeSettings = structuredClone(DEFAULT_SETTINGS);

	async onload(): Promise<void> {
		await this.loadSettings();

		this.addSettingTab(new FolderTreeSettingTab(this.app, this));

		this.registerEvent(
			this.app.workspace.on("file-menu", (menu: Menu, file: TAbstractFile) => {
				if (!(file instanceof TFolder)) {
					return;
				}
				this.populateFolderContextMenu(menu, file);
			})
		);

		this.addCommand({
			id: "create-folder-tree-in-current-folder",
			name: "Crear árbol de carpetas en la carpeta actual",
			callback: () => {
				const activeFile = this.app.workspace.getActiveFile();
				const targetFolder = activeFile?.parent ?? this.app.vault.getRoot();
				this.openTemplatePicker(targetFolder);
			},
		});
	}

	async loadSettings(): Promise<void> {
		const loaded = (await this.loadData()) as Partial<FolderTreeSettings> | null;
		this.settings = {
			menuMode: loaded?.menuMode === "modal" ? "modal" : "submenu",
			templates: Array.isArray(loaded?.templates)
				? loaded.templates.map((tpl, idx) => ({
						id: typeof tpl?.id === "string" && tpl.id ? tpl.id : `tpl-${idx}`,
						name: typeof tpl?.name === "string" ? tpl.name : `Plantilla ${idx + 1}`,
						definition: typeof tpl?.definition === "string" ? tpl.definition : "",
						rootMode: normalizeRootMode((tpl as { rootMode?: unknown })?.rootMode),
				  }))
				: structuredClone(DEFAULT_SETTINGS.templates),
		};
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	private populateFolderContextMenu(menu: Menu, folder: TFolder): void {
		const templates = this.settings.templates;

		if (templates.length === 0) {
			menu.addItem((item) => {
				item
					.setTitle("Crear árbol de carpetas (configurar)")
					.setIcon("folder-tree")
					.onClick(() => this.openSettings());
			});
			return;
		}

		if (this.settings.menuMode === "modal") {
			menu.addItem((item) => {
				item
					.setTitle("Crear árbol de carpetas...")
					.setIcon("folder-tree")
					.onClick(() => this.openTemplatePicker(folder));
			});
			return;
		}

		menu.addItem((item) => {
			item.setTitle("Crear árbol de carpetas").setIcon("folder-tree");

			const setSubmenu = (item as unknown as { setSubmenu?: () => Menu }).setSubmenu;
			if (typeof setSubmenu !== "function") {
				item.onClick(() => this.openTemplatePicker(folder));
				return;
			}

			const submenu: Menu = setSubmenu.call(item);
			const visibleTemplates = templates.slice(0, MAX_INLINE_SUBMENU_ITEMS);

			for (const template of visibleTemplates) {
				const label = template.name.trim() || "(Sin nombre)";
				submenu.addItem((subItem: MenuItem) => {
					subItem
						.setTitle(label)
						.setIcon("folder-plus")
						.onClick(() => {
							this.handleTemplateSelection(folder, template);
						});
				});
			}

			if (templates.length > MAX_INLINE_SUBMENU_ITEMS) {
				submenu.addSeparator();
				submenu.addItem((subItem: MenuItem) => {
					subItem
						.setTitle(`Buscar entre todas (${templates.length})...`)
						.setIcon("search")
						.onClick(() => this.openTemplatePicker(folder));
				});
			}
		});
	}

	private openTemplatePicker(folder: TFolder): void {
		if (this.settings.templates.length === 0) {
			new Notice("No hay plantillas configuradas. Agrega una en los ajustes del plugin.");
			this.openSettings();
			return;
		}

		new TemplateSuggestModal(this.app, this.settings.templates, (template) => {
			this.handleTemplateSelection(folder, template);
		}).open();
	}

	private handleTemplateSelection(folder: TFolder, template: FolderTreeTemplate): void {
		const templateName = template.name.trim() || "(Sin nombre)";
		const parsed = parseFolderTree(template.definition);

		if (parsed.entries.length === 0) {
			new Notice(`La plantilla "${templateName}" no tiene carpetas ni archivos válidos.`);
			return;
		}

		if (template.rootMode === "direct") {
			void this.applyTemplate(folder, template, { mode: "direct" });
			return;
		}

		new RootFolderPromptModal({
			app: this.app,
			template,
			targetFolder: folder,
			rootMode: template.rootMode,
			onConfirm: (rootOptions) => {
				void this.applyTemplate(folder, template, rootOptions);
			},
		}).open();
	}

	private async applyTemplate(
		folder: TFolder,
		template: FolderTreeTemplate,
		rootOptions: ApplyRootOptions
	): Promise<void> {
		const templateName = template.name.trim() || "(Sin nombre)";
		const result = await createFolderTreeInFolder(
			this.app,
			folder,
			template.definition,
			rootOptions
		);

		const createdParts: string[] = [];
		if (result.createdFolders.length > 0) {
			createdParts.push(
				`${result.createdFolders.length} ${
					result.createdFolders.length === 1 ? "carpeta" : "carpetas"
				}`
			);
		}
		if (result.createdFiles.length > 0) {
			createdParts.push(
				`${result.createdFiles.length} ${
					result.createdFiles.length === 1 ? "archivo en blanco" : "archivos en blanco"
				}`
			);
		}
		if (result.copiedFiles.length > 0) {
			createdParts.push(
				`${result.copiedFiles.length} ${
					result.copiedFiles.length === 1 ? "archivo copiado" : "archivos copiados"
				}`
			);
		}

		let headline: string;
		if (createdParts.length > 0) {
			headline = `Se crearon ${createdParts.join(", ")} usando "${templateName}"`;
		} else if (
			result.existed.length > 0 &&
			result.missingSources.length === 0 &&
			result.skippedConflicts.length === 0 &&
			result.failed.length === 0
		) {
			headline = `Todos los elementos de "${templateName}" ya existían (${result.existed.length})`;
		} else {
			headline = `No se crearon elementos nuevos usando "${templateName}"`;
		}

		const details: string[] = [];
		if (createdParts.length > 0 && result.existed.length > 0) {
			details.push(
				`${result.existed.length} ya ${result.existed.length === 1 ? "existía" : "existían"}`
			);
		}
		if (result.missingSources.length > 0) {
			details.push(
				`${result.missingSources.length} ${
					result.missingSources.length === 1
						? "archivo de origen no encontrado"
						: "archivos de origen no encontrados"
				}`
			);
		}
		if (result.skippedConflicts.length > 0) {
			details.push(
				`${result.skippedConflicts.length} omitido${
					result.skippedConflicts.length === 1 ? "" : "s"
				} por conflicto`
			);
		}
		if (result.failed.length > 0) {
			details.push(`${result.failed.length} con error`);
		}

		const message =
			details.length > 0 ? `${headline} (${details.join(", ")}).` : `${headline}.`;

		new Notice(message);
	}

	private openSettings(): void {
		const setting = (
			this.app as unknown as {
				setting?: { open: () => void; openTabById: (id: string) => void };
			}
		).setting;
		if (setting) {
			setting.open();
			setting.openTabById(this.manifest.id);
		}
	}
}
