import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	applyRootFolderOption,
	flattenTreeToEntries,
	formatTreePreview,
	parseFolderTree,
	resolveCopiedFileName,
	serializeTreeToDefinition,
	validateFolderName,
} from "../src/parser.ts";

describe("parseFolderTree", () => {
	it("parses the exact indented dash example accurately", () => {
		const input = [
			"FolderA",
			"- FolderB",
			"         -FolderE",
			"         -FolderF",
			"- FolderC",
			"- FolderD",
		].join("\n");

		const result = parseFolderTree(input);

		assert.deepEqual(result.warnings, []);
		assert.equal(result.folderCount, 6);
		assert.equal(result.fileCount, 0);
		assert.deepEqual(result.paths, [
			"FolderA",
			"FolderA/FolderB",
			"FolderA/FolderB/FolderE",
			"FolderA/FolderB/FolderF",
			"FolderA/FolderC",
			"FolderA/FolderD",
		]);
	});

	it("handles pure bullet trees with spaces", () => {
		const input = [
			"- Projects",
			"  - Web",
			"    - Frontend",
			"    - Backend",
			"  - Mobile",
			"- Archive",
		].join("\n");

		const result = parseFolderTree(input);

		assert.deepEqual(result.warnings, []);
		assert.deepEqual(result.paths, [
			"Projects",
			"Projects/Web",
			"Projects/Web/Frontend",
			"Projects/Web/Backend",
			"Projects/Mobile",
			"Archive",
		]);
	});

	it("handles pure indentation without bullets", () => {
		const input = ["Root1", "  Child1", "    Grandchild1", "Root2", "  Child2"].join("\n");

		const result = parseFolderTree(input);

		assert.deepEqual(result.warnings, []);
		assert.deepEqual(result.paths, [
			"Root1",
			"Root1/Child1",
			"Root1/Child1/Grandchild1",
			"Root2",
			"Root2/Child2",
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

	it("parses blank files, explicit English and legacy Spanish prefixes, and vault wikilinks", () => {
		const input = [
			"Course",
			"- 01 Notes",
			"  - notes.md",
			"  - [[Templates/Class.md]]",
			"  - [[Templates/Rubric.pdf|Evaluation.pdf]]",
			"  - file: links.custom",
			"  - archivo: legacy.txt",
			"- 02 Resources",
			"  - sheet.xlsx",
			"  - folder.md/",
			"  - folder: ExplicitFolder",
			"  - carpeta: LegacyFolder",
			"  - v1.0",
			"  - 2026.01",
			"  - Dr. Smith",
		].join("\n");

		const result = parseFolderTree(input);

		assert.deepEqual(result.warnings, []);
		assert.equal(result.folderCount, 9);
		assert.equal(result.fileCount, 6);

		assert.deepEqual(
			result.entries.map((e) => ({ kind: e.kind, path: e.path, sourcePath: e.sourcePath })),
			[
				{ kind: "folder", path: "Course", sourcePath: undefined },
				{ kind: "folder", path: "Course/01 Notes", sourcePath: undefined },
				{ kind: "blank-file", path: "Course/01 Notes/notes.md", sourcePath: undefined },
				{
					kind: "copy-file",
					path: "Course/01 Notes/Class.md",
					sourcePath: "Templates/Class.md",
				},
				{
					kind: "copy-file",
					path: "Course/01 Notes/Evaluation.pdf",
					sourcePath: "Templates/Rubric.pdf",
				},
				{
					kind: "blank-file",
					path: "Course/01 Notes/links.custom",
					sourcePath: undefined,
				},
				{
					kind: "blank-file",
					path: "Course/01 Notes/legacy.txt",
					sourcePath: undefined,
				},
				{ kind: "folder", path: "Course/02 Resources", sourcePath: undefined },
				{ kind: "blank-file", path: "Course/02 Resources/sheet.xlsx", sourcePath: undefined },
				{ kind: "folder", path: "Course/02 Resources/folder.md", sourcePath: undefined },
				{ kind: "folder", path: "Course/02 Resources/ExplicitFolder", sourcePath: undefined },
				{ kind: "folder", path: "Course/02 Resources/LegacyFolder", sourcePath: undefined },
				{ kind: "folder", path: "Course/02 Resources/v1.0", sourcePath: undefined },
				{ kind: "folder", path: "Course/02 Resources/2026.01", sourcePath: undefined },
				{ kind: "folder", path: "Course/02 Resources/Dr. Smith", sourcePath: undefined },
			]
		);
	});

	it("does not allow nesting children inside a file node", () => {
		const input = ["Root", "- notes.md", "  - subfolder"].join("\n");
		const result = parseFolderTree(input);

		assert.deepEqual(
			result.entries.map((e) => ({ kind: e.kind, path: e.path })),
			[
				{ kind: "folder", path: "Root" },
				{ kind: "blank-file", path: "Root/notes.md" },
				{ kind: "folder", path: "Root/subfolder" },
			]
		);
	});

	it("handles CRLF line endings, blank lines, tabs, trailing slashes, and * / + bullets", () => {
		const input = "\r\nRoot/\r\n\t* Sub1\r\n\t\t+ Sub2/\r\n\r\n\t- Sub3\r\n";
		const result = parseFolderTree(input);

		assert.deepEqual(result.warnings, []);
		assert.deepEqual(result.paths, ["Root", "Root/Sub1", "Root/Sub1/Sub2", "Root/Sub3"]);
	});

	it("warns and skips invalid folder names without corrupting sibling nesting", () => {
		const input = [
			"Root",
			"- Valid1",
			"- Invalid:name",
			"- Valid2",
			"- ...",
			"- with/slash",
		].join("\n");

		const result = parseFolderTree(input);

		assert.equal(result.warnings.length, 3);
		assert.deepEqual(result.paths, ["Root", "Root/Valid1", "Root/Valid2"]);
	});

	it("warns on empty bullet lines and empty wikilinks", () => {
		const input = ["Root", "- ", "- [[]]", "- Child"].join("\n");
		const result = parseFolderTree(input);

		assert.equal(result.warnings.length, 2);
		assert.deepEqual(result.paths, ["Root", "Root/Child"]);
	});

	it("warns and merges duplicate sibling folder names and skips duplicate files", () => {
		const input = [
			"Root",
			"- Docs",
			"  - PDF",
			"  - notes.md",
			"- Docs",
			"  - Notes",
			"  - notes.md",
		].join("\n");

		const result = parseFolderTree(input);

		assert.equal(result.warnings.length, 2);
		assert.deepEqual(result.paths, ["Root", "Root/Docs", "Root/Docs/PDF", "Root/Docs/Notes"]);
		assert.equal(result.fileCount, 1);
	});

	it("formats preview tree cleanly including files and missing source indicator", () => {
		const result = parseFolderTree(
			"FolderA\n- notes.md\n- [[Templates/ok.pdf]]\n- [[Templates/missing.pdf]]"
		);
		const preview = formatTreePreview(result.roots, {
			sourceExists: (src) => src.includes("ok.pdf"),
		});

		assert.equal(
			preview,
			[
				"└── FolderA/",
				"    ├── 📄 notes.md (blank)",
				"    ├── 📋 ok.pdf (← Templates/ok.pdf)",
				"    └── 📋 missing.pdf (⚠ not found: Templates/missing.pdf)",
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

describe("serializeTreeToDefinition", () => {
	it("round-trips folders, blank files, extension-named folders, and vault copies", () => {
		const original = [
			{
				kind: "folder" as const,
				name: "Project",
				lineNumber: 1,
				children: [
					{ kind: "folder" as const, name: "docs.md", lineNumber: 2, children: [] },
					{ kind: "blank-file" as const, name: "README.md", lineNumber: 3, children: [] },
					{
						kind: "copy-file" as const,
						name: "Class 01.md",
						sourcePath: "Templates/Class.md",
						alias: "Class 01.md",
						lineNumber: 4,
						children: [],
					},
					{
						kind: "copy-file" as const,
						name: "Guide.pdf",
						sourcePath: "Resources/Guide.pdf",
						lineNumber: 5,
						children: [],
					},
				],
			},
			{ kind: "folder" as const, name: "Archive", lineNumber: 6, children: [] },
			{ kind: "blank-file" as const, name: "index.custom", lineNumber: 7, children: [] },
		];

		const serialized = serializeTreeToDefinition(original);
		const reparsed = parseFolderTree(serialized);

		assert.deepEqual(reparsed.warnings, []);
		assert.deepEqual(
			reparsed.entries.map((e) => ({ kind: e.kind, path: e.path, sourcePath: e.sourcePath })),
			[
				{ kind: "folder", path: "Project", sourcePath: undefined },
				{ kind: "folder", path: "Project/docs.md", sourcePath: undefined },
				{ kind: "blank-file", path: "Project/README.md", sourcePath: undefined },
				{
					kind: "copy-file",
					path: "Project/Class 01.md",
					sourcePath: "Templates/Class.md",
				},
				{
					kind: "copy-file",
					path: "Project/Guide.pdf",
					sourcePath: "Resources/Guide.pdf",
				},
				{ kind: "folder", path: "Archive", sourcePath: undefined },
				{ kind: "blank-file", path: "index.custom", sourcePath: undefined },
			]
		);
	});
});

describe("applyRootFolderOption", () => {
	it("returns original roots in direct mode", () => {
		const parsed = parseFolderTree("FolderA\n- FolderB\n- notes.md");
		const applied = applyRootFolderOption(parsed.roots, { mode: "direct", rootName: "Ignore" });
		assert.deepEqual(
			flattenTreeToEntries(applied).map((e) => e.path),
			["FolderA", "FolderA/FolderB", "FolderA/notes.md"]
		);
	});

	it("renames single root folder in rename-root mode", () => {
		const parsed = parseFolderTree("FolderA\n- FolderB\n- notes.md");
		const applied = applyRootFolderOption(parsed.roots, {
			mode: "rename-root",
			rootName: "Calculus I",
		});
		assert.deepEqual(
			flattenTreeToEntries(applied).map((e) => e.path),
			["Calculus I", "Calculus I/FolderB", "Calculus I/notes.md"]
		);
		assert.equal(parsed.roots[0].name, "FolderA");
	});

	it("wraps multiple roots in wrap mode (and rename-root fallback)", () => {
		const parsed = parseFolderTree("- Notes\n- Tasks\n- index.md");
		const wrapped = applyRootFolderOption(parsed.roots, {
			mode: "wrap",
			rootName: "Semester 2026",
		});
		const renamedFallback = applyRootFolderOption(parsed.roots, {
			mode: "rename-root",
			rootName: "Semester 2026",
		});
		const expected = [
			"Semester 2026",
			"Semester 2026/Notes",
			"Semester 2026/Tasks",
			"Semester 2026/index.md",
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
		assert.equal(resolveCopiedFileName("Template.md"), "Template.md");
		assert.equal(resolveCopiedFileName("Template.md", "Summary"), "Summary.md");
		assert.equal(resolveCopiedFileName("Rubric.pdf", "Evaluation.pdf"), "Evaluation.pdf");
		assert.equal(resolveCopiedFileName("Rubric.pdf", "Evaluation"), "Evaluation.pdf");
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
		assert.ok(validateFolderName("folder."));
		assert.equal(validateFolderName("01 - Notes (2026)"), null);
	});
});
