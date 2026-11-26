import * as z from "zod";

// Also the MCP output schema, so the descriptions are written for the model.
export const buildFailureSchema = z.object({
  kind: z.enum(["compile", "link", "cmake"]),
  logLine: z.number().int().describe("1-based line in the build log"),
  message: z.string(),
  file: z
    .string()
    .optional()
    .describe("Source, object, or CMake file the tool reported, as written in the log"),
  line: z.number().int().optional().describe("Line within `file`"),
  code: z.string().optional().describe("Diagnostic code, e.g. C2065 or LNK2019"),
  excerpt: z
    .string()
    .describe("The matched log line plus a few following lines (notes, CMake detail)"),
});

export type BuildFailure = z.infer<typeof buildFailureSchema>;

const EXCERPT_LINES = 6;

type Match = Omit<BuildFailure, "logLine" | "excerpt">;
type Matcher = (text: string) => Match | null;

// Ordered most-specific first. Each matcher sees one log line.
const matchers: Matcher[] = [
  // MSVC compiler and linker: `1>D:\a.cpp(12,5): error C2065: msg`,
  // `main.obj : error LNK2019: msg`
  (text) => {
    const m =
      /^(?:\d+>)?\s*(.+?)(?:\((\d+)(?:,\d+)?\))?\s*:\s*(?:fatal\s+)?error\s+([A-Z]+\d+)\s*:\s*(.*)$/.exec(
        text,
      );
    if (!m) return null;
    return {
      kind: m[3]!.startsWith("LNK") ? "link" : "compile",
      message: m[4]!,
      file: m[1]!,
      ...(m[2] ? { line: Number(m[2]) } : {}),
      code: m[3]!,
    };
  },
  // GCC/Clang: `src/a.cpp:12:5: error: msg` (column optional)
  (text) => {
    const m = /^(.+?):(\d+):(?:\d+:)?\s*(?:fatal\s+)?error:\s*(.*)$/.exec(text);
    if (!m) return null;
    return { kind: "compile", message: m[3]!, file: m[1]!, line: Number(m[2]) };
  },
  // GNU ld: `main.cpp:(.text+0x5): undefined reference to `foo()'`
  (text) => {
    const m = /undefined reference to .*$/.exec(text);
    return m ? { kind: "link", message: m[0] } : null;
  },
  // lld / ld: `ld.lld: error: undefined symbol: foo()`
  (text) => {
    const m = /^(?:\S*[\\/])?(?:ld|ld\.lld|ld64\.lld|lld-link)(?:\.exe)?:\s*error:\s*(.*)$/.exec(
      text,
    );
    return m ? { kind: "link", message: m[1]! } : null;
  },
  // CMake: `CMake Error at CMakeLists.txt:10 (find_package):` or `CMake Error: msg`
  (text) => {
    const m = /^CMake Error(?: at (.+?):(\d+))?[^:]*:\s*(.*)$/.exec(text);
    if (!m) return null;
    return {
      kind: "cmake",
      message: m[3]!,
      ...(m[1] ? { file: m[1], line: Number(m[2]) } : {}),
    };
  },
];

/**
 * Returns the first compiler, linker, or CMake error in a build log, or null.
 * Later errors are usually consequences of the first, so only one is returned.
 */
export function findFirstFailure(log: string): BuildFailure | null {
  const logLines = log.split(/\r?\n/);
  for (const [index, text] of logLines.entries()) {
    for (const matcher of matchers) {
      const match = matcher(text);
      if (!match) continue;
      const following = logLines.slice(index + 1, index + EXCERPT_LINES);
      // CMake puts the message on the indented lines after the header.
      if (!match.message) {
        match.message = following.find((l) => l.trim())?.trim() ?? "";
      }
      return {
        ...match,
        logLine: index + 1,
        excerpt: [text, ...following].join("\n").trimEnd(),
      };
    }
  }
  return null;
}
