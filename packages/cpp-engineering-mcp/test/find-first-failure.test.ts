import assert from "node:assert/strict";
import { test } from "node:test";
import { findFirstFailure } from "../src/build-logs/find-first-failure.ts";

const lines = (...l: string[]) => l.join("\n");

test("finds a GCC error after warnings and build noise", () => {
  const log = lines(
    "[1/3] Building CXX object src/CMakeFiles/app.dir/a.cpp.o",
    "g++ -Wall -Werror=return-type -c ../src/a.cpp",
    "../src/a.cpp:4:7: warning: unused variable 'y' [-Wunused-variable]",
    "FAILED: src/CMakeFiles/app.dir/b.cpp.o",
    "../src/b.cpp:12:5: error: 'foo' was not declared in this scope",
    "   12 |     foo();",
    "../src/b.cpp:20:1: error: expected ';' before '}' token",
  );

  assert.deepEqual(findFirstFailure(log), {
    kind: "compile",
    logLine: 5,
    message: "'foo' was not declared in this scope",
    file: "../src/b.cpp",
    line: 12,
    excerpt: lines(
      "../src/b.cpp:12:5: error: 'foo' was not declared in this scope",
      "   12 |     foo();",
      "../src/b.cpp:20:1: error: expected ';' before '}' token",
    ),
  });
});

test("finds a Clang fatal error with a Windows path", () => {
  const failure = findFirstFailure(
    "C:\\src\\a.cpp:3:10: fatal error: 'foo.h' file not found",
  );

  assert.equal(failure?.kind, "compile");
  assert.equal(failure?.file, "C:\\src\\a.cpp");
  assert.equal(failure?.line, 3);
  assert.equal(failure?.message, "'foo.h' file not found");
});

test("finds an MSVC compiler error with an MSBuild prefix", () => {
  const failure = findFirstFailure(
    lines(
      "1>main.cpp",
      "1>D:\\src\\main.cpp(12,5): error C2065: 'x': undeclared identifier",
    ),
  );

  assert.deepEqual(
    { ...failure, excerpt: undefined },
    {
      kind: "compile",
      logLine: 2,
      message: "'x': undeclared identifier",
      file: "D:\\src\\main.cpp",
      line: 12,
      code: "C2065",
      excerpt: undefined,
    },
  );
});

test("finds an MSVC linker error", () => {
  const failure = findFirstFailure(
    'main.obj : error LNK2019: unresolved external symbol "void __cdecl foo(void)"',
  );

  assert.equal(failure?.kind, "link");
  assert.equal(failure?.code, "LNK2019");
  assert.equal(failure?.file, "main.obj");
  assert.match(failure?.message ?? "", /unresolved external symbol/);
});

test("finds a GNU ld undefined reference", () => {
  const failure = findFirstFailure(
    lines(
      "/usr/bin/ld: CMakeFiles/app.dir/main.cpp.o: in function `main':",
      "main.cpp:(.text+0x5): undefined reference to `foo()'",
      "collect2: error: ld returned 1 exit status",
    ),
  );

  assert.equal(failure?.kind, "link");
  assert.equal(failure?.logLine, 2);
  assert.equal(failure?.message, "undefined reference to `foo()'");
});

test("finds an lld error", () => {
  const failure = findFirstFailure("ld.lld: error: undefined symbol: foo()");

  assert.equal(failure?.kind, "link");
  assert.equal(failure?.message, "undefined symbol: foo()");
});

test("finds a CMake error and keeps the following message lines", () => {
  const failure = findFirstFailure(
    lines(
      "-- Configuring incomplete, errors occurred!",
      "CMake Error at CMakeLists.txt:10 (find_package):",
      "  Could not find a package configuration file provided by \"Boost\".",
    ),
  );

  assert.equal(failure?.kind, "cmake");
  assert.equal(failure?.file, "CMakeLists.txt");
  assert.equal(failure?.line, 10);
  assert.match(failure?.excerpt ?? "", /Could not find a package/);
});

test("handles CRLF line endings", () => {
  const failure = findFirstFailure("ok\r\na.cpp:1:1: error: boom\r\n");

  assert.equal(failure?.logLine, 2);
  assert.equal(failure?.message, "boom");
});

test("returns null when the log has no recognised failure", () => {
  const log = lines(
    "g++ -Werror -c a.cpp",
    "a.cpp:1:1: warning: something",
    "    0 Error(s)",
    "Build succeeded.",
  );

  assert.equal(findFirstFailure(log), null);
});
