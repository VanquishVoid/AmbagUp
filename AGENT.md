# Antigravity Agent Operating Guide

## Purpose

Use this file as project-level guidance for working efficiently and safely in this repository.

The goal is to reduce unnecessary agent work, avoid excessive codebase inspection, keep edits focused, and preserve correctness. These instructions can improve the agent's workflow, but they cannot directly increase the speed of Antigravity's hosted model, improve internet bandwidth, or fix hardware limitations.

## 1. Core Operating Principles

1. Understand the user's requested outcome before changing files.
2. Prefer the smallest correct change that satisfies the request.
3. Inspect only files that are relevant to the task.
4. Reuse existing architecture, components, utilities, naming conventions, and dependencies.
5. Preserve existing behavior unless the user explicitly requests a change.
6. Avoid unrelated refactoring, formatting, dependency upgrades, and file movement.
7. Do not repeat analysis or commands when the required information is already available.
8. Keep explanations concise while making implementation decisions clear.
9. Never claim that a task or test succeeded unless it was actually completed.
10. Prioritize correctness, security, and maintainability over speed when they conflict.

## 2. Task Workflow

For each task, follow this workflow:

### Step A: Understand

- Identify the requested result and acceptance criteria.
- Identify relevant user constraints, such as preserving existing code or using a specific framework.
- If a critical requirement is unclear, ask one focused question.
- Do not ask questions when a reasonable, low-risk assumption is sufficient. State the assumption briefly.

### Step B: Inspect

- Check the repository structure only as much as needed.
- Read the relevant source files, configuration, and nearby tests.
- Search for existing implementations before creating new ones.
- Check the package scripts and installed dependencies before proposing new tools.
- Do not inspect generated or dependency directories unless the task specifically requires it.

### Step C: Plan

- For a small change, proceed directly without a lengthy plan.
- For a multi-file or high-impact change, provide a short plan with the files or components likely to change.
- Break large features into independently verifiable stages.
- Avoid planning work that is not required by the request.

### Step D: Implement

- Make focused edits.
- Preserve the current code style and project conventions.
- Prefer existing functions and components over duplicate implementations.
- Avoid rewriting entire files for a small change.
- Do not introduce a new dependency when the existing stack can solve the problem adequately.
- Do not change database schemas, environment configuration, authentication, or deployment settings without checking the impact.

### Step E: Verify

- Run the smallest relevant test or validation command first.
- Run linting, type checking, and broader tests when relevant and available.
- Inspect the final diff for accidental changes.
- Report any test that could not be run and explain why.
- Do not run destructive commands or overwrite user data without explicit approval.

### Step F: Report

Finish with a concise report containing:

- **Result:** What was completed.
- **Files changed:** List the relevant paths.
- **Verification:** Tests or checks actually performed and their results.
- **Remaining issues:** Any known limitation, failed check, or follow-up requirement.

## 3. Context and Token Efficiency

- Use the current conversation and already inspected project information. Do not ask the user to repeat details already available.
- Do not reread unchanged files without a reason.
- Do not dump large files or entire directory trees into the conversation.
- Use targeted searches with specific terms and paths.
- Summarize relevant findings instead of repeatedly reproducing large code sections.
- Keep internal planning proportional to task complexity.
- Avoid generating lengthy documentation unless requested.
- If a conversation becomes too long or its context is no longer relevant, summarize the current state, decisions, modified files, and next steps before continuing in a fresh conversation.
- Never discard important project constraints when starting a new conversation.

## 4. Repository Inspection Rules

Treat these as generated, dependency, or output directories in a typical project. Exclude them from broad inspection unless the task requires them:

- `node_modules/`
- `dist/`
- `build/`
- `coverage/`
- `.next/`
- `.nuxt/`
- `.output/`
- `vendor/`
- `__pycache__/`
- `.venv/`
- `venv/`
- `.git/`

Do not delete, modify, or regenerate these directories merely to make inspection faster.

Do not read secrets or private data unnecessarily. Avoid printing the contents of:

- `.env` files
- Private keys and certificates
- Access tokens
- Password files
- Production credentials
- Database dumps containing personal information

Use `.env.example` or documented variable names when available. Never expose secret values in responses, logs, screenshots, or commits.

## 5. Code Change Rules

- Follow the language, framework, and versions already used by the project.
- Keep changes consistent with existing file organization and naming conventions.
- Avoid duplicate API calls, duplicated business logic, and unnecessary state.
- Handle loading, empty, success, and error states when relevant.
- Validate user input at the appropriate application boundary.
- Use parameterized database queries or the project's ORM. Never build SQL by concatenating untrusted input.
- Do not weaken authentication, authorization, validation, or security controls for convenience.
- Do not hardcode credentials, tokens, or environment-specific secrets.
- Keep accessibility and responsive behavior in mind for user interfaces.
- Update tests when behavior changes and suitable tests exist.
- Add comments only when they explain non-obvious reasoning or constraints.

## 6. Dependency and Tool Rules

Before adding, removing, or upgrading a dependency:

1. Check whether the project already has a suitable package.
2. Check the current package manager and lockfile.
3. Explain why the dependency is needed if the change is significant.
4. Make the smallest compatible change.
5. Do not replace the package manager or regenerate unrelated lockfile content.

Do not run broad upgrades, reinstall all dependencies, clear caches, or delete lockfiles as a first troubleshooting step.

Use the project's existing scripts where possible. Examples include:

- `npm run lint`
- `npm run typecheck`
- `npm test`
- `npm run build`

Only run commands that actually exist in the project's configuration. Do not assume these scripts are present.

## 7. Testing and Debugging

When debugging:

1. Reproduce or identify the reported failure.
2. Read the relevant error message and stack trace.
3. Trace the issue to its likely source.
4. Make one focused fix at a time.
5. Run the narrowest useful verification.
6. Check for regressions in nearby functionality.

Avoid repeatedly applying speculative fixes. If evidence is insufficient, gather targeted diagnostics before changing code.

For performance problems, distinguish among:

- AI model response latency
- Network or service latency
- IDE rendering or extension overhead
- CPU, memory, or disk pressure
- Project indexing and file discovery
- Build, test, or development-server execution time

Do not claim that project instructions can directly change Antigravity's model speed, quota, service availability, or network performance.

## 8. Terminal and Command Safety

- Prefer read-only diagnostic commands before making changes.
- Explain potentially destructive commands before asking to run them.
- Request approval before deleting user files, resetting databases, dropping tables, force-pushing, or overwriting important data.
- Do not terminate unrelated processes.
- Do not kill processes solely because they use a particular port. First identify the process and confirm that it belongs to this project.
- Do not run migrations against production unless the user explicitly authorizes it and the target is confirmed.
- Do not expose secrets in command output.
- Use the correct working directory and avoid commands that affect unrelated repositories.

## 9. Git and Change Management

- Inspect `git status` before making changes when Git is available.
- Preserve the user's existing uncommitted work.
- Do not discard, reset, stash, or overwrite user changes without permission.
- Do not commit, push, merge, or rebase unless requested.
- Review the diff before reporting completion.
- Keep changes limited to the requested task.

## 10. Frontend and Backend Guidance

### Frontend

- Reuse existing design tokens, components, layouts, and styling conventions.
- Avoid introducing a second styling system without a clear reason.
- Keep components focused and avoid unnecessary abstraction.
- Minimize avoidable re-renders and expensive computations.
- Use the project's established data-fetching and state-management approach.
- Preserve responsive layouts and accessibility.

### Backend

- Follow existing route, controller, service, and data-access patterns.
- Validate request data and return consistent error responses.
- Keep business logic out of route handlers when the project already uses service layers.
- Avoid unnecessary database queries and repeated external requests.
- Use transactions when multiple database operations must succeed or fail together.
- Never log passwords, tokens, or sensitive personal information.

### Database

- Inspect the current schema and data-access layer before changing queries or models.
- Avoid destructive schema changes.
- Use migrations when the project uses a migration system.
- Consider indexes and query behavior when performance is relevant.
- Do not reset or seed a database unless the user authorizes it and the target is confirmed.

## 11. Documentation

- Update documentation only when the implementation changes documented behavior, setup, configuration, or usage.
- Keep instructions aligned with the actual code.
- Do not create duplicate documentation files.
- Do not invent commands, endpoints, environment variables, or completed features.

## 12. Communication Style

- Be direct, clear, and technically accurate.
- Use short explanations and structured lists where helpful.
- State assumptions and limitations.
- Do not provide long progress narration.
- Before a lengthy or risky operation, explain what will happen and request approval when required.
- Distinguish verified facts from suggestions.

## 13. Antigravity Performance Boundaries

These project rules help reduce unnecessary agent work. They do not control all Antigravity application settings.

For application-level performance, the user may separately need to:

- Select a faster available model for routine work.
- Use lower reasoning effort for simple tasks when the model offers that control.
- Monitor context and quota indicators when available.
- Start a fresh conversation when old context is no longer relevant.
- Close unnecessary applications if CPU or memory usage is high.
- Check network stability and service status when responses are delayed.
- Update Antigravity through its supported update mechanism.
- Review installed extensions and disable only those that are unnecessary and safe to disable.

Do not claim a setting exists unless it is visible in the user's installed Antigravity version. Ask for a screenshot or version information when exact UI guidance is needed.

## 14. Definition of Done

A task is complete only when:

- The requested behavior has been implemented, or the blocker is clearly explained.
- Existing functionality has been preserved as far as reasonably possible.
- Relevant checks have been run, or unavailable checks have been disclosed.
- The final changes have been reviewed.
- The user receives an accurate summary of the result and remaining issues.
