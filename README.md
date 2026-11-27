# Turborepo & Nx Config Viewer for VS Code

Inspect `turbo.json`, `nx.json`, `project.json` and `pnpm-workspace.yaml` files in VS Code without running the Turbo daemon, starting Nx, or making any network requests. Monorepo task pipelines often break caching or leak environment variables because a cacheable `build` task is missing `outputs`, a persistent `dev` task leaves caching turned on, a `dependsOn` edge creates a cycle, or `passThroughEnv` exposes a wildcard `*` or secret token. This extension parses Turborepo, Nx and pnpm workspace configs statically in plain JavaScript with zero cloud calls.

![Turborepo & Nx Config Viewer showing task pipeline dependency graph, cache inputs and outputs audit, env and passThroughEnv inspector, and workspace package map](images/screenshot.png)

## What it opens

- `turbo.json` Turborepo v1 (`pipeline`) and v2 (`tasks`) configuration files.
- `nx.json` Nx workspace configuration (`targetDefaults`, `namedInputs`, `plugins`, `workspaceLayout`).
- `project.json` Nx per-project target and executor definitions.
- `pnpm-workspace.yaml` pnpm workspace package globs and version catalogs.
- Any matching file via the Command Palette or Explorer context menu (Open in Turborepo & Nx Config Viewer).
- Nothing to install, no Turbo or Nx CLI invoked, no cloud or network calls.

## The free part

- Monorepo summary bar: shows tool (`Turborepo`, `Nx`, or `pnpm Workspace`), schema or format, line count, and counts for tasks/targets, cache rules, env variables, workspace entries and static findings.
- Task pipeline dependency graph: ordered table of tasks and targets with `dependsOn` edges, upstream `^` markers, persistence flags and cycle detection.
- Cache inputs and outputs audit: flags cacheable build tasks missing `outputs`, persistent tasks with cache enabled, wildcard env passthroughs, and secret-like keys in `globalEnv` or `passThroughEnv`.
- Dedicated tabs for All Entries, Task Pipeline, Cache & Inputs, Env & Workspaces, and Static Findings.

## The Pro tools, with 1 free try

Pro adds the audit, diff and export steps: generate a Markdown task graph, cache inputs/outputs, env passthrough and workspace audit for one file or a folder, compare two `turbo.json`, `nx.json`, `project.json` or `pnpm-workspace.yaml` files in Markdown, or export Markdown and CSV task and cache inventories locally. Your first try of each Pro tool is free. Zovo Pro is USD 19 once, and the team licence is USD 59.

## Why not plain text

Reading a large `turbo.json` or `nx.json` in plain text makes it easy to miss a `build` target without `outputs`, a `persistent: true` task still cached, or a wildcard `*` inside `globalPassThroughEnv`. A local inspector puts the task graph, cache rules, env variables, workspace globs and findings on one screen.

## More tools by Zovo

See full docs and install options at [vscode.zovo.one/extensions/zovo-turborepo-nx-config-viewer/](https://vscode.zovo.one/extensions/zovo-turborepo-nx-config-viewer/), browse all Zovo VS Code extensions at [vscode.zovo.one](https://vscode.zovo.one/), or explore [Zovo Pro](https://vscode.zovo.one/pro/).
