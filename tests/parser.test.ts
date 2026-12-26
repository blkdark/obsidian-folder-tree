import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	applyRootFolderOption,
	flattenTreeToEntries,
	formatTreePreview,
	parseFolderTree,
	resolveCopiedFileName,
	validateFolderName,
} from "../src/parser.ts";

describe("parseFolderTree", () => {
	it("parses the exact user example accurately", () => {
		const input = [
			"carpetaA",
			"- carpetaB",
			"         -carpetaE",
			"         -carpetaF",
			"- carpetaC",
			"- carpetaD",
		].join("\n");

		const result = parseFolderTree(input);

		assert.deepEqual(result.warnings, []);
		assert.equal(result.folderCount, 6);
		assert.equal(result.fileCount, 0);
		assert.deepEqual(result.paths, [
			"carpetaA",
			"carpetaA/carpetaB",
			"carpetaA/carpetaB/carpetaE",
			"carpetaA/carpetaB/carpetaF",
			"carpetaA/carpetaC",
			"carpetaA/carpetaD",
		]);
	});

	it("handles pure bullet trees with spaces", () => {
		const input = [
			"- Proyectos",
			"  - Web",
			"    - Frontend",
			"    - Backend",
			"  - Movil",
			"- Archivo",
		].join("\n");

		const result = parseFolderTree(input);

		assert.deepEqual(result.warnings, []);
		assert.deepEqual(result.paths, [
			"Proyectos",
			"Proyectos/Web",
			"Proyectos/Web/Frontend",
			"Proyectos/Web/Backend",
			"Proyectos/Movil",
			"Archivo",
		]);
	});

	it("handles pure indentation without bullets", () => {
		const input = ["Raiz1", "  Hija1", "    Nieta1", "Raiz2", "  Hija2"].join("\n");

		const result = parseFolderTree(input);

		assert.deepEqual(result.warnings, []);
		assert.deepEqual(result.paths, [
			"Raiz1",
			"Raiz1/Hija1",
			"Raiz1/Hija1/Nieta1",
			"Raiz2",
			"Raiz2/Hija2",
		]);
	});

	it("handles multiple non-bullet roots with bullets at indent 0", () => {
		const input = [
			"Frontend",
			"- src",
			"  - components",
			"- public",
			"Backend",
			"- src",
			"  - routes",
		].join("\n");

		const result = parseFolderTree(input);

		assert.deepEqual(result.warnings, []);
		assert.deepEqual(result.paths, [
			"Frontend",
			"Frontend/src",
			"Frontend/src/components",
			"Frontend/public",
			"Backend",
			"Backend/src",
			"Backend/src/routes",
		]);
	});

	it("parses blank files, explicit prefixes, and vault wikilink copies", () => {
		const input = [
			"Curso",
			"- 01 Apuntes",
			"  - notas.md",
			"  - [[Plantillas/Clase.md]]",
			"  - [[Plantillas/Rubrica.pdf|Evaluacion.pdf]]",
			"  - archivo: enlaces.custom",
			"- 02 Recursos",
			"  - tabla.xlsx",
			"  - carpeta.md/",
			"  - v1.0",
			"  - 2026.01",
			"  - Dr. Perez",
		].join("\n");

		const result = parseFolderTree(input);

		assert.deepEqual(result.warnings, []);
		assert.equal(result.folderCount, 7);
		assert.equal(result.fileCount, 5);

		assert.deepEqual(
			result.entries.map((e) => ({ kind: e.kind, path: e.path, sourcePath: e.sourcePath })),
			[
				{ kind: "folder", path: "Curso", sourcePath: undefined },
				{ kind: "folder", path: "Curso/01 Apuntes", sourcePath: undefined },
				{ kind: "blank-file", path: "Curso/01 Apuntes/notas.md", sourcePath: undefined },
				{
					kind: "copy-file",
					path: "Curso/01 Apuntes/Clase.md",
					sourcePath: "Plantillas/Clase.md",
				},
				{
					kind: "copy-file",
					path: "Curso/01 Apuntes/Evaluacion.pdf",
					sourcePath: "Plantillas/Rubrica.pdf",
				},
				{
					kind: "blank-file",
					path: "Curso/01 Apuntes/enlaces.custom",
					sourcePath: undefined,
				},
				{ kind: "folder", path: "Curso/02 Recursos", sourcePath: undefined },
				{ kind: "blank-file", path: "Curso/02 Recursos/tabla.xlsx", sourcePath: undefined },
				{ kind: "folder", path: "Curso/02 Recursos/carpeta.md", sourcePath: undefined },
				{ kind: "folder", path: "Curso/02 Recursos/v1.0", sourcePath: undefined },
				{ kind: "folder", path: "Curso/02 Recursos/2026.01", sourcePath: undefined },
				{ kind: "folder", path: "Curso/02 Recursos/Dr. Perez", sourcePath: undefined },
			]
		);
	});

	it("does not allow nesting children inside a file node", () => {
		const input = ["Raiz", "- notas.md", "  - subcarpeta"].join("\n");
		const result = parseFolderTree(input);

		assert.deepEqual(
			result.entries.map((e) => ({ kind: e.kind, path: e.path })),
			[
				{ kind: "folder", path: "Raiz" },
				{ kind: "blank-file", path: "Raiz/notas.md" },
				{ kind: "folder", path: "Raiz/subcarpeta" },
			]
		);
	});

	it("handles CRLF line endings, blank lines, tabs, trailing slashes, and * / + bullets", () => {
		const input = "\r\nRaiz/\r\n\t* Sub1\r\n\t\t+ Sub2/\r\n\r\n\t- Sub3\r\n";
		const result = parseFolderTree(input);

		assert.deepEqual(result.warnings, []);
		assert.deepEqual(result.paths, ["Raiz", "Raiz/Sub1", "Raiz/Sub1/Sub2", "Raiz/Sub3"]);
	});

	it("warns and skips invalid folder names without corrupting sibling nesting", () => {
		const input = [
			"Raiz",
			"- Valida1",
			"- Invalida:nombre",
			"- Valida2",
			"- ...",
			"- con/barra",
		].join("\n");

		const result = parseFolderTree(input);

		assert.equal(result.warnings.length, 3);
		assert.deepEqual(result.paths, ["Raiz", "Raiz/Valida1", "Raiz/Valida2"]);
	});

	it("warns on empty bullet lines and empty wikilinks", () => {
		const input = ["Raiz", "- ", "- [[]]", "- Hija"].join("\n");
		const result = parseFolderTree(input);

		assert.equal(result.warnings.length, 2);
		assert.deepEqual(result.paths, ["Raiz", "Raiz/Hija"]);
	});

	it("warns and merges duplicate sibling folder names and skips duplicate files", () => {
		const input = [
			"Raiz",
			"- Docs",
			"  - PDF",
			"  - notas.md",
			"- Docs",
			"  - Notas",
			"  - notas.md",
		].join("\n");

		const result = parseFolderTree(input);

		assert.equal(result.warnings.length, 2);
		assert.deepEqual(result.paths, ["Raiz", "Raiz/Docs", "Raiz/Docs/PDF", "Raiz/Docs/Notas"]);
		assert.equal(result.fileCount, 1);
	});

	it("formats preview tree cleanly including files and missing source indicator", () => {
		const result = parseFolderTree(
			"carpetaA\n- notas.md\n- [[Templates/ok.pdf]]\n- [[Templates/falta.pdf]]"
		);
		const preview = formatTreePreview(result.roots, {
			sourceExists: (src) => src.includes("ok.pdf"),
		});

		assert.equal(
			preview,
			[
				"└── carpetaA/",
				"    ├── 📄 notas.md (en blanco)",
				"    ├── 📋 ok.pdf (← Templates/ok.pdf)",
				"    └── 📋 falta.pdf (⚠ no encontrado: Templates/falta.pdf)",
			].join("\n")
		);
	});

	it("returns empty output for empty input", () => {
		const result = parseFolderTree("   \n\n\t");
		assert.deepEqual(result.roots, []);
		assert.deepEqual(result.entries, []);
		assert.deepEqual(result.paths, []);
		assert.deepEqual(result.warnings, []);
	});
});

describe("applyRootFolderOption", () => {
	it("returns original roots in direct mode", () => {
		const parsed = parseFolderTree("carpetaA\n- carpetaB\n- notas.md");
		const applied = applyRootFolderOption(parsed.roots, { mode: "direct", rootName: "Ignorar" });
		assert.deepEqual(
			flattenTreeToEntries(applied).map((e) => e.path),
			["carpetaA", "carpetaA/carpetaB", "carpetaA/notas.md"]
		);
	});

	it("renames single root folder in rename-root mode", () => {
		const parsed = parseFolderTree("carpetaA\n- carpetaB\n- notas.md");
		const applied = applyRootFolderOption(parsed.roots, {
			mode: "rename-root",
			rootName: "Calculo I",
		});
		assert.deepEqual(
			flattenTreeToEntries(applied).map((e) => e.path),
			["Calculo I", "Calculo I/carpetaB", "Calculo I/notas.md"]
		);
		// Ensure original parsed nodes were not mutated
		assert.equal(parsed.roots[0].name, "carpetaA");
	});

	it("wraps multiple roots in wrap mode (and rename-root fallback)", () => {
		const parsed = parseFolderTree("- Apuntes\n- Tareas\n- indice.md");
		const wrapped = applyRootFolderOption(parsed.roots, {
			mode: "wrap",
			rootName: "Semestre 2026",
		});
		const renamedFallback = applyRootFolderOption(parsed.roots, {
			mode: "rename-root",
			rootName: "Semestre 2026",
		});
		const expected = [
			"Semestre 2026",
			"Semestre 2026/Apuntes",
			"Semestre 2026/Tareas",
			"Semestre 2026/indice.md",
		];
		assert.deepEqual(
			flattenTreeToEntries(wrapped).map((e) => e.path),
			expected
		);
		assert.deepEqual(
			flattenTreeToEntries(renamedFallback).map((e) => e.path),
			expected
		);
	});
});

describe("resolveCopiedFileName", () => {
	it("preserves source extension when alias has none", () => {
		assert.equal(resolveCopiedFileName("Plantilla.md"), "Plantilla.md");
		assert.equal(resolveCopiedFileName("Plantilla.md", "Resumen"), "Resumen.md");
		assert.equal(resolveCopiedFileName("Rubrica.pdf", "Evaluacion.pdf"), "Evaluacion.pdf");
		assert.equal(resolveCopiedFileName("Rubrica.pdf", "Evaluacion"), "Evaluacion.pdf");
	});
});

describe("validateFolderName", () => {
	it("rejects reserved and invalid names", () => {
		assert.ok(validateFolderName(""));
		assert.ok(validateFolderName("."));
		assert.ok(validateFolderName(".."));
		assert.ok(validateFolderName("a\\b"));
		assert.ok(validateFolderName("a/b"));
		assert.ok(validateFolderName("a:b"));
		assert.ok(validateFolderName("a*b"));
		assert.ok(validateFolderName("a?b"));
		assert.ok(validateFolderName('a"b'));
		assert.ok(validateFolderName("a<b>b"));
		assert.ok(validateFolderName("a|b"));
		assert.ok(validateFolderName("carpeta."));
		assert.equal(validateFolderName("01 - Notas (2026)"), null);
	});
});
