# Project Roadmap: AI Engineering Assistant for C++ Codebases

## Objective

Build a portfolio project demonstrating the ability to develop AI engineering tools for a large, mature C++ codebase.

The project should demonstrate four core competencies:

1. Engineering-environment integrations using MCP
2. Context and retrieval for large C++ codebases
3. Evaluation and regression testing of AI agents
4. Guardrails and human-in-the-loop review

Additional competencies:

- Building an LLM agent using the Claude Agent SDK
- Integrating with Gerrit and TeamCity
- Using clangd and C++ quality tooling

## Target environment

- Public C++ codebase: Inkscape
- Agent and tooling language: TypeScript
- Agent framework: Claude Agent SDK
- Tool integration: MCP
- Code review: Gerrit
- CI/CD: TeamCity
- C++ semantic navigation: clangd
- Evaluation: Promptfoo initially; consider Inspect AI if needed
- Quality tooling: clang-tidy and AddressSanitizer

## Development hosts

- Phase 1 started on a small machine (2 cores, 3.7 GB RAM).
- Work moved to a 24-core, 32 GB host during Phase 1. It is large enough for TeamCity, Inkscape builds, and clangd indexing.

## Phase 1: MCP and engineering integrations

### Learning objectives

Understand:

- MCP tools, resources, and prompts
- MCP transports and lifecycle
- Tool schemas and structured results
- Error handling
- Authentication and permissions
- MCP client and server integration

Study:

- Anthropic Academy: Introduction to MCP
- MCP specification
- MCP Advanced Topics
- Official Gerrit MCP Server
- VS Code MCP documentation

### Implementation

Create a TypeScript MCP server named cpp-engineering-mcp.

Initial tools:

- get_build_failure
- get_change
- get_review_comments
- search_code

Set up a local Gerrit instance using Docker.

Practice:

- Creating a repository
- Pushing changes for review
- Retrieving changes through the REST API
- Reading and posting review comments
- Understanding labels and permissions

Build-log source: local log files first, behind a small interface. A TeamCity adapter follows at the start of Phase 2.

### Milestone

An MCP server that retrieves real build information and Gerrit change data, registered in an IDE.

### Status: complete (2026-11-26)

All four tools work from VS Code chat: `get_build_failure`, `get_change`, `get_review_comments`, and `search_code`. The Gerrit tools were checked against local Gerrit. The server is registered in `.vscode/mcp.json`.

Decisions and deviations:

- Build logs come from hand-written sample logs in `packages/cpp-engineering-mcp/sample-build-logs/`, not real CI output. The parser has not yet been run on a real Inkscape build log.
- Local Gerrit 3.14.6 runs from `local-gerrit/docker-compose.yml` on `localhost:8081`, because host port 8080 was taken. It uses development auth, so it is bound to localhost only.
- Gerrit 3.14 replaced HTTP passwords with HTTP credential tokens. The server reads `GERRIT_URL`, `GERRIT_USER`, and `GERRIT_TOKEN`.
- Secrets live in a gitignored `.env` loaded with Node's `--env-file`, because Copilot's MCP host does not support `envFile`.
- `search_code` uses `git grep` over tracked files in `CODE_REPO_DIR`. It is text search only; semantic navigation is Phase 3.
- Tools set `openWorldHint: false`, because each talks to one configured service. Tool output is still marked as untrusted in each tool's description.
- The server refuses to start if any configuration is missing or invalid. There are no fallback defaults.

Known gaps:

- Test fixtures for Gerrit responses are hand-written from the REST documentation. Real responses were checked manually through VS Code chat only.
- Build-log parsing does not handle ANSI colour codes or test-runner failures.
- An unexpected file-read error message can include the log directory path.

## Phase 2: Claude Agent SDK

### Learning objectives

Understand:

- Tool-use loops
- Agent state
- Multi-step execution
- Tool result handling
- Failure recovery
- Agent SDK hooks
- Subagents and delegation

Study:

- Building with the Claude API
- Claude Agent SDK overview
- Agent SDK Quickstart
- Agent loop
- TypeScript SDK reference

### Implementation

Create a build-triage-agent.

Workflow:

1. Receive a build ID.
2. Retrieve the build log.
3. Identify the first meaningful failure.
4. Search relevant C++ code.
5. Inspect the associated Gerrit change.
6. Draft an evidence-based triage report.
7. Post a comment for human review.

Run the agent from a TeamCity build step.

Initially, the agent should investigate and report without modifying code.

### Milestone

A working Agent SDK application that uses MCP tools to investigate a build failure and posts a triage comment to local Gerrit.

## Phase 3: C++ context and retrieval

### Learning objectives

Understand:

- Repository maps
- AST-based retrieval
- Symbol-level navigation
- LSP and clangd
- Header/source relationships
- Call hierarchy
- Build configuration
- compile_commands.json

Study:

- Anthropic: Effective context engineering
- Aider repository map
- clangd index design
- clangd configuration
- Serena
- clangd-mcp

### Implementation

Extend cpp-engineering-mcp with semantic navigation tools:

- find_symbol
- find_references
- get_definition
- get_call_hierarchy
- get_file_outline

Create a lightweight repository map.

Configure clangd for Inkscape and investigate the compile database requirements.

### Benchmark

Create approximately 20 code-navigation and architecture questions with known answers.

Compare:

A. Plain agent with repository access

B. Agent with repository map and project conventions

C. Agent with repository map and clangd semantic tools

Measure:

- Answer accuracy
- Execution time
- Token usage
- Relevant evidence retrieved

### Milestone

A context benchmark demonstrating whether semantic retrieval improves code understanding.

## Phase 4: Agent evaluation

### Learning objectives

Understand:

- Task-based evaluation
- Deterministic graders
- LLM-as-judge
- Human grading
- Regression testing
- pass@k and pass^k
- Productivity measurement

Study:

- Anthropic: Demystifying evals for AI agents
- Hamel Husain and Shreya Shankar: AI Evals FAQ
- Promptfoo coding-agent evaluation
- Inspect AI as an alternative

### Implementation

Create cpp-agent-evals.

Start with approximately 20 tasks.

Include:

- Build-failure diagnosis
- Symbol and function identification
- Code-navigation questions
- Bug fixes
- Unit-test additions
- Small, well-defined coding tasks

Use deterministic graders for:

- Correct files or symbols
- Compilation
- Test results
- Expected code changes

Use LLM judges only for subjective qualities such as triage usefulness.

Run multiple trials per task.

Record:

- Task ID
- Model and configuration
- Pass/fail
- Trial count
- Execution time
- Token usage or cost
- Transcript location
- Failure category

### Milestone

A repeatable regression suite with baseline results and a basic report.

Do not build a React dashboard until the evaluation harness is reliable.

## Phase 5: Guardrails and human review

### Learning objectives

Understand:

- Least-privilege access
- Sandboxing
- Tool permissions
- Prompt injection
- Untrusted repository content
- Secret handling
- Network restrictions
- Agent hooks
- Human approval workflows

Study:

- OWASP agent security guidance
- OWASP MCP Security Cheat Sheet
- Claude Code permissions
- Claude Code sandboxing
- Claude Code hooks
- Promptfoo coding-agent red teaming

### Implementation

Add:

- Sandboxed agent execution
- Restricted write access
- Restricted network access
- Explicit approval for sensitive operations
- clang-tidy quality gates
- Unit-test gates
- AddressSanitizer build where supported
- Agent-generated change identification
- Audit logging

Create a dedicated Gerrit bot account.

The agent may create or update changes and post automated review comments.

The agent must not:

- Approve its own changes
- Vote Code-Review +2
- Submit or merge changes
- Bypass quality gates
- Modify its own permissions

Write a one-page agent contribution policy and a concise threat model.

### Milestone

A guarded agent pipeline with automated quality gates and human-controlled review.

## Five-week schedule

### Week 1: Integration

- MCP fundamentals
- Local Gerrit
- Gerrit REST API
- Initial MCP server
- IDE integration

Deliverable: Working MCP server with Gerrit and build tools.

### Week 2: Agent

- Claude Agent SDK
- Build-triage agent
- MCP tool integration
- TeamCity execution
- Gerrit triage comments

Deliverable: Working build-triage workflow.

### Week 3: Context

- Inkscape setup
- clangd configuration
- Repository map
- Semantic retrieval
- Context benchmark

Deliverable: Three-way retrieval comparison.

### Week 4: Evaluation

- Promptfoo
- Task set
- Deterministic graders
- Multiple trials
- Regression reporting

Deliverable: Repeatable agent evaluation suite.

### Week 5: Security and presentation

- Sandbox and permissions
- clang-tidy and sanitizer gates
- Gerrit bot permissions
- Red-team tests
- Contribution policy
- README and demo

Deliverable: Guarded capstone with measured results.

## Definition of done

The project should demonstrate:

- MCP server connected to an IDE
- Real Gerrit integration
- Build triage using the Claude Agent SDK
- TeamCity execution
- clangd-based semantic retrieval
- Context benchmark
- Repeatable agent evaluation
- Regression results across multiple trials
- Automated quality gates
- Human-controlled Gerrit review
- Security documentation
- Architecture documentation
- Five-minute demo

## Deferred work

Do not prioritize until the core project is complete:

- AWS deployment
- WASM / Emscripten
- Graph RAG or knowledge graphs
- Multiple issue-tracker integrations
- Full multi-agent orchestration
- React evaluation dashboard

## Final portfolio outcome

One public repository demonstrating an AI engineering assistant for a large C++ codebase.

The project should include an architecture diagram, setup instructions, evaluation methodology, measured results, security policy, and a short demo video.

Never invent performance results or claim unimplemented capabilities.
