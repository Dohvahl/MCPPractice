import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { GitCodeSearch } from "../src/code-search/git-code-search.ts";

/** A throwaway git repo with `files` added to the index. */
async function makeRepo(t: test.TestContext, files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "code-search-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q", dir]);
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), content);
  }
  execFileSync("git", ["-C", dir, "add", "."]);
  return dir;
}

const files = {
  "src/sp-shape.cpp": "#include \"sp-shape.h\"\nvoid SPShape::update() {\n  a.b();\n}\n",
  "src/sp-shape.h": "class SPShape {\n  void update();\n};\n",
  "src/ui/canvas.cpp": "// axb\nvoid Canvas::update() {}\n",
  "README.md": "Run inkscape --version\n",
};

test("finds a fixed string with file, line, and text", async (t) => {
  const search = new GitCodeSearch(await makeRepo(t, files));

  const result = await search.search({ query: "SPShape::update" });

  assert.deepEqual(result, {
    matches: [{ file: "src/sp-shape.cpp", line: 2, text: "void SPShape::update() {" }],
    truncated: false,
  });
});

test("treats regex characters literally unless regex is requested", async (t) => {
  const search = new GitCodeSearch(await makeRepo(t, files));

  const literal = await search.search({ query: "a.b" });
  const regex = await search.search({ query: "a.b", regex: true });

  assert.deepEqual(literal.matches.map((m) => m.file), ["src/sp-shape.cpp"]);
  assert.deepEqual(regex.matches.map((m) => m.file).sort(), [
    "src/sp-shape.cpp",
    "src/ui/canvas.cpp",
  ]);
});

test("restricts the search to a pathspec", async (t) => {
  const search = new GitCodeSearch(await makeRepo(t, files));

  const result = await search.search({ query: "update", path: "src/*.h" });

  assert.deepEqual(result.matches, [{ file: "src/sp-shape.h", line: 2, text: "  void update();" }]);
});

test("returns no matches as an empty result, not an error", async (t) => {
  const search = new GitCodeSearch(await makeRepo(t, files));

  assert.deepEqual(await search.search({ query: "nothing-matches-this" }), {
    matches: [],
    truncated: false,
  });
});

test("stops at maxResults and reports truncation", async (t) => {
  const search = new GitCodeSearch(await makeRepo(t, files));

  const result = await search.search({ query: "update", maxResults: 2 });

  assert.equal(result.matches.length, 2);
  assert.equal(result.truncated, true);
});

test("searches for a query that looks like a git option", async (t) => {
  const search = new GitCodeSearch(await makeRepo(t, files));

  const result = await search.search({ query: "--version" });

  assert.deepEqual(result.matches.map((m) => m.file), ["README.md"]);
});

test("rejects a path that could leave the repository", async (t) => {
  const search = new GitCodeSearch(await makeRepo(t, files));

  for (const path of ["../other", "src/../../x", "/etc", "C:/x", ":(top)src", "\\\\server\\share"]) {
    await assert.rejects(search.search({ query: "x", path }), /Invalid path/, path);
  }
});

test("rejects a repository directory that is relative or not a git repo", async () => {
  assert.throws(() => new GitCodeSearch("repo"), /must be an absolute path/);
  assert.throws(() => new GitCodeSearch(tmpdir()), /is not a git repository/);
});
