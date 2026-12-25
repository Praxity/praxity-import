import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { verify } from "../src/verify.ts";

function fakeStudio(version: string): string {
	const file = join(mkdtempSync(join(tmpdir(), "praxity-import-fake-studio-")), "praxity.mjs");
	writeFileSync(
		file,
		`const [cmd] = process.argv.slice(2);
if (cmd === "--version") console.log(${JSON.stringify(version)});
else if (cmd === "inspect") console.log(JSON.stringify({ ok: true, lessons: [] }));
else if (cmd === "export") console.log(JSON.stringify({ ok: true, accessibility: { status: "passed" } }));
`,
	);
	return file;
}

test("--verify refuses every Studio CLI except 0.3, the only release that reads the grammar and escapes Import writes", async () => {
	for (const version of ["0.1.8", "0.2.0", "0.4.0", "0.10.2", "1.0.0"]) {
		process.env.PRAXITY_CLI = fakeStudio(version);
		const result = await verify(mkdtempSync(join(tmpdir(), "praxity-import-course-")), []);
		assert.equal(result.parse.ok, false, version);
		assert.match(result.parse.error ?? "", new RegExp(`Studio CLI ${version.replaceAll(".", "\\.")} .*grammar 3.*Studio 0\\.3\\.0 is required`), version);
		assert.equal(result.export, undefined, `${version} is not asked to export`);
	}
});

test("--verify accepts Studio 0.3", async () => {
	for (const version of ["0.3.0", "0.3.1"]) {
		process.env.PRAXITY_CLI = fakeStudio(version);
		const result = await verify(mkdtempSync(join(tmpdir(), "praxity-import-course-")), []);
		assert.equal(result.parse.ok, true, version);
		assert.deepEqual(result.export, { ok: true, accessibility: "passed" }, version);
	}
});
