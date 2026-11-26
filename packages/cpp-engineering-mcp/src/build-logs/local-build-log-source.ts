import { readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import type { BuildLogSource } from "./build-log-source.ts";

// A plain file-name stem: no separators, drive letters, or leading dot, so the
// resolved path can never leave the log directory.
const BUILD_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** Reads `<logDir>/<buildId>.log`. */
export class LocalBuildLogSource implements BuildLogSource {
  readonly #logDir: string;

  constructor(logDir: string) {
    // Absolute so the directory doesn't depend on whichever cwd the process has.
    if (!isAbsolute(logDir)) {
      throw new Error(
        `Build log directory must be an absolute path, got ${JSON.stringify(logDir)}`,
      );
    }
    this.#logDir = logDir;
  }

  async getLog(buildId: string): Promise<string> {
    if (!BUILD_ID.test(buildId)) {
      throw new Error(`Invalid build ID: ${JSON.stringify(buildId)}`);
    }
    try {
      return await readFile(join(this.#logDir, `${buildId}.log`), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        throw new Error(`No build log for build ${buildId}`);
      }
      throw error;
    }
  }
}
