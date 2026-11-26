# Sample build logs

Synthetic logs for trying `get_build_failure` locally (`BUILD_LOG_DIR` points here
in `.vscode/mcp.json`). They imitate Inkscape builds but are hand-written, not
captured from real CI runs.

| Build ID | Contents |
|---|---|
| 1001 | Ninja + GCC compile error (after a warning) |
| 1002 | MSBuild + MSVC linker error (LNK2019) |
| 1003 | Clean build, no failure |
