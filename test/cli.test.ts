import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { pathToFileURL } from "node:url";

function setup(t: TestContext) {
	const root = mkdtempSync(join(tmpdir(), "praxity-import-cli-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const input = join(root, "package");
	const parent = join(root, "courses");
	const output = join(parent, "course");
	mkdirSync(input);
	mkdirSync(join(output, "assets"), { recursive: true });
	writeFileSync(join(input, "index.html"), "<main><h1>New course</h1><p>New text.</p></main>");
	writeFileSync(join(output, "import-report.json"), "{}");
	writeFileSync(join(output, "01-old.prax"), "My edits");
	writeFileSync(join(output, "assets/old.png"), "png");
	const preload = join(root, "fail-renames.mjs");
	writeFileSync(preload, `import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
const failing = new Set((process.env.FAIL_RENAMES ?? "").split(",").map(Number));
const rename = fs.rename;
let calls = 0;
fs.rename = async (from, to) => {
	if (failing.has(++calls)) throw Object.assign(new Error("EPERM: operation not permitted, rename"), { code: "EPERM" });
	return rename(from, to);
};
syncBuiltinESMExports();
`);
	const run = (failRenames = "", from = input) => {
		const result = spawnSync(process.execPath, ["--import", pathToFileURL(preload).href, "src/cli.ts", from, "--output", output, "--force"], { encoding: "utf8", env: { ...process.env, FAIL_RENAMES: failRenames } });
		return { status: result.status, stderr: result.stderr, json: JSON.parse(result.stdout) as { ok: boolean; error?: { code: string; message: string } } };
	};
	const only = (kind: string) => {
		const names = readdirSync(parent).filter((name) => name.startsWith(`course.${kind}-`));
		assert.equal(names.length, 1, `one ${kind} folder in ${readdirSync(parent).join(", ")}`);
		return join(parent, names[0]!);
	};
	return { root, parent, output, run, only };
}

const files = (dir: string) => Object.fromEntries((readdirSync(dir, { recursive: true }) as string[]).filter((f) => statSync(join(dir, f)).isFile()).map((f) => [f.replaceAll("\\", "/"), readFileSync(join(dir, f), "utf8")]).sort());
const OLD = { "01-old.prax": "My edits", "assets/old.png": "png", "import-report.json": "{}" };
const assertNew = (dir: string) => {
	assert.deepEqual(Object.keys(files(dir)), ["01-imported-course.prax", "course.yaml", "import-report.json"]);
	assert.match(files(dir)["01-imported-course.prax"]!, /New text\./);
};

test("--force replaces the previous import and leaves nothing beside it", (t) => {
	const { parent, output, run } = setup(t);
	const result = run();
	assert.equal(result.status, 0, result.stderr);
	assertNew(output);
	assert.deepEqual(readdirSync(parent), ["course"]);
});

test("--force keeps the previous import when the package cannot be imported", (t) => {
	const { root, parent, output, run } = setup(t);
	writeFileSync(join(root, "broken.zip"), "not a zip");
	const result = run("", join(root, "broken.zip"));
	assert.equal(result.status, 1);
	assert.deepEqual(files(output), OLD);
	assert.deepEqual(readdirSync(parent), ["course"]);
});

test("--force keeps both courses when the previous import cannot be moved", (t) => {
	const { output, run, only } = setup(t);
	const result = run("1");
	assert.equal(result.status, 1);
	assert.deepEqual(files(output), OLD);
	const kept = only("importing");
	assertNew(kept);
	assert.equal(result.json.error?.code, "import_failed");
	assert.ok(result.json.error.message.includes(kept));
	assert.match(result.json.error.message, /previous import is unchanged/);
});

test("--force puts the previous import back when the new one cannot take its place", (t) => {
	const { parent, output, run, only } = setup(t);
	const result = run("2");
	assert.equal(result.status, 1);
	assert.deepEqual(files(output), OLD);
	assertNew(only("importing"));
	assert.equal(readdirSync(parent).length, 2);
});

test("--force names both folders when the previous import cannot be put back", (t) => {
	const { run, only } = setup(t);
	const result = run("2,3");
	assert.equal(result.status, 1);
	assert.deepEqual(files(only("previous")), OLD);
	assertNew(only("importing"));
	assert.ok(result.json.error?.message.includes(only("previous")));
	assert.ok(result.json.error?.message.includes(only("importing")));
});

test("--force succeeds with a warning when the old files cannot be deleted", { skip: (process.platform === "win32" || process.getuid?.() === 0) && "needs a folder this user cannot empty" }, (t) => {
	const { output, run, only } = setup(t);
	chmodSync(join(output, "assets"), 0o555);
	const result = run();
	const left = only("previous");
	chmodSync(join(left, "assets"), 0o755);
	assert.equal(result.status, 0, result.stderr);
	assertNew(output);
	assert.ok(result.stderr.includes(left));
});
