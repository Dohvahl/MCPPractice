import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { LocalBuildLogSource } from "../src/build-logs/local-build-log-source.ts";

async function makeLogDir(t: test.TestContext): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "build-logs-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("reads <buildId>.log from the configured directory", async (t) => {
  const dir = await makeLogDir(t);
  await writeFile(join(dir, "1234.log"), "error: boom\n");

  const source = new LocalBuildLogSource(dir);

  assert.equal(await source.getLog("1234"), "error: boom\n");
});

test("rejects a build ID that is not a plain name", async (t) => {
  const source = new LocalBuildLogSource(await makeLogDir(t));

  for (const buildId of ["../secret", "..", "a/b", "a\\b", "", "C:x"]) {
    await assert.rejects(source.getLog(buildId), /Invalid build ID/, buildId);
  }
});

test("reports a missing build without leaking the directory path", async (t) => {
  const dir = await makeLogDir(t);
  const source = new LocalBuildLogSource(dir);

  await assert.rejects(source.getLog("9999"), (error: Error) => {
    assert.match(error.message, /No build log for build 9999/);
    assert.ok(!error.message.includes(dir));
    return true;
  });
});

test("rejects a relative log directory", () => {
  assert.throws(
    () => new LocalBuildLogSource("logs"),
    /Build log directory must be an absolute path, got "logs"/,
  );
});
