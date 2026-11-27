'use strict';
// Offline zero-cloud parser and static auditor for turbo.json, nx.json, project.json and pnpm-workspace.yaml.

const SECRET_ENV_RE = /(SECRET|TOKEN|PASSWORD|PRIVATE_KEY|API_KEY|AUTH_KEY|CREDENTIAL)/i;
const BUILD_LIKE_RE = /^(build|compile|bundle|typecheck|tsc|test|lint)$/i;

function stripJsonc(text) {
  let out = '';
  let inStr = false;
  let esc = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];
    if (inStr) {
      out += ch;
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      out += ch;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i += 1;
      out += '\n';
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i += 1;
      i += 1;
      continue;
    }
    out += ch;
  }
  return out.replace(/,\s*([}\]])/g, '$1');
}

function stripQuotes(s) {
  const t = String(s || '').trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) return t.slice(1, -1);
  return t;
}

function findLine(lines, key) {
  const quoted = `"${key}"`;
  const idx = lines.findIndex((l) => l.includes(quoted) || l.includes(key));
  return idx >= 0 ? idx + 1 : 1;
}

function detectCycles(tasks) {
  const graph = new Map();
  for (const t of tasks) {
    const edges = (t.dependsOn || [])
      .map((d) => String(d))
      .filter((d) => !d.startsWith('^') && !d.includes('#'));
    graph.set(t.name, edges);
  }
  const cycles = new Set();
  const state = new Map(); // 0=unvisited, 1=visiting, 2=done

  function dfs(node) {
    state.set(node, 1);
    for (const next of (graph.get(node) || [])) {
      if (!graph.has(next)) continue;
      if (state.get(next) === 1) {
        cycles.add(node);
        cycles.add(next);
      } else if (!state.get(next)) {
        dfs(next);
      }
    }
    state.set(node, 2);
  }

  for (const name of graph.keys()) {
    if (!state.get(name)) dfs(name);
  }
  return cycles;
}

function parsePnpmWorkspaceYaml(text) {
  const lines = text.split(/\r?\n/);
  const workspaces = [];
  const catalogs = [];
  let section = '';
  let subCatalog = '';

  for (let i = 0; i < lines.length; i += 1) {
    const lineNo = i + 1;
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const indent = raw.search(/\S/);

    if (indent === 0) {
      const m = trimmed.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
      if (m) {
        section = m[1];
        subCatalog = '';
      }
      continue;
    }

    if (section === 'packages') {
      const lm = trimmed.match(/^-\s+(.+)$/);
      if (lm) {
        const pattern = stripQuotes(lm[1]);
        workspaces.push({
          line: lineNo,
          pattern,
          kind: pattern.startsWith('!') ? 'exclude' : 'include',
          scope: 'pnpm-workspace',
          raw,
        });
      }
    } else if (section === 'catalog') {
      const kv = trimmed.match(/^(['"]?[^:'"]+['"]?):\s*(.+)$/);
      if (kv) {
        catalogs.push({
          line: lineNo,
          catalog: 'default',
          pkg: stripQuotes(kv[1]),
          version: stripQuotes(kv[2]),
          raw,
        });
      }
    } else if (section === 'catalogs') {
      if (indent === 2 && trimmed.endsWith(':')) {
        subCatalog = stripQuotes(trimmed.slice(0, -1));
      } else if (indent >= 4 && subCatalog) {
        const kv = trimmed.match(/^(['"]?[^:'"]+['"]?):\s*(.+)$/);
        if (kv) {
          catalogs.push({
            line: lineNo,
            catalog: subCatalog,
            pkg: stripQuotes(kv[1]),
            version: stripQuotes(kv[2]),
            raw,
          });
        }
      }
    }
  }

  return { workspaces, catalogs };
}

function parseMonorepoConfig(bufOrText, fileName = 'turbo.json') {
  const text = Buffer.isBuffer(bufOrText) ? bufOrText.toString('utf8') : String(bufOrText || '');
  const lines = text.split(/\r?\n/);
  const totalLines = text ? lines.length : 0;
  const lower = String(fileName || '').toLowerCase();

  const tasks = [];
  const cacheRules = [];
  const envVars = [];
  const workspaces = [];
  const findings = [];
  const rows = [];

  let tool = 'Turborepo';
  let schema = 'v2';

  const addFinding = (severity, category, rule, line, target, message, bucket) => {
    const f = { severity, category, rule, line, target, message };
    findings.push(f);
    if (bucket) bucket.push(f);
  };

  if (lower.endsWith('pnpm-workspace.yaml') || (!text.trimStart().startsWith('{') && /^packages:/m.test(text))) {
    tool = 'pnpm Workspace';
    schema = 'yaml';
    const parsed = parsePnpmWorkspaceYaml(text);
    for (const w of parsed.workspaces) {
      workspaces.push(w);
      const rowFinds = [];
      if (w.pattern === '**' || w.pattern === '**/*') {
        addFinding('warning', 'workspace', 'broad-workspace-glob', w.line, w.pattern, 'Workspace glob matches all nested directories and may pull in build artifacts or fixtures.', rowFinds);
      }
      const errCount = rowFinds.filter((x) => x.severity === 'error').length;
      const warnCount = rowFinds.filter((x) => x.severity === 'warning').length;
      rows.push({
        index: rows.length + 1,
        line: w.line,
        name: w.pattern,
        kind: 'workspace',
        section: 'packages',
        signature: w.kind,
        badge: w.kind,
        risk: errCount ? `${errCount} error(s)` : (warnCount ? `${warnCount} warning(s)` : 'ok'),
        errorCount: errCount,
        warningCount: warnCount,
        raw: w.raw,
        findings: rowFinds,
        attrs: [
          { key: 'Pattern', value: w.pattern },
          { key: 'Rule', value: w.kind },
          { key: 'Scope', value: w.scope },
        ],
      });
    }
    for (const c of parsed.catalogs) {
      rows.push({
        index: rows.length + 1,
        line: c.line,
        name: c.pkg,
        kind: 'config',
        section: `catalog:${c.catalog}`,
        signature: c.version,
        badge: 'catalog',
        risk: 'ok',
        errorCount: 0,
        warningCount: 0,
        raw: c.raw,
        findings: [],
        attrs: [
          { key: 'Catalog', value: c.catalog },
          { key: 'Package', value: c.pkg },
          { key: 'Pinned Version', value: c.version },
        ],
      });
    }
  } else {
    let obj;
    try {
      obj = JSON.parse(stripJsonc(text));
    } catch (e) {
      throw new Error(`Invalid JSON in ${fileName}: ${e.message}`);
    }

    const isNxProject = lower === 'project.json' || (obj.targets && typeof obj.targets === 'object');
    const isNxRoot = lower === 'nx.json' || Boolean(obj.targetDefaults || obj.namedInputs || obj.workspaceLayout);

    if (isNxProject) {
      tool = 'Nx Project';
      schema = obj.projectType || 'project.json';
      const projName = obj.name || pathBase(fileName);
      workspaces.push({
        line: findLine(lines, 'name'),
        pattern: obj.root || '.',
        kind: obj.projectType || 'application',
        scope: `${projName}${Array.isArray(obj.tags) && obj.tags.length ? ` [${obj.tags.join(', ')}]` : ''}`,
        raw: JSON.stringify({ name: projName, root: obj.root, sourceRoot: obj.sourceRoot, tags: obj.tags }, null, 2),
      });

      for (const [tName, cfg] of Object.entries(obj.targets || {})) {
        const line = findLine(lines, tName);
        const deps = Array.isArray(cfg.dependsOn) ? cfg.dependsOn.map((d) => (typeof d === 'string' ? d : (d.target || JSON.stringify(d)))) : [];
        const outputs = Array.isArray(cfg.outputs) ? cfg.outputs : [];
        const inputs = Array.isArray(cfg.inputs) ? cfg.inputs : [];
        const cache = cfg.cache !== false;
        const persistent = Boolean(cfg.continuous || (cfg.options && cfg.options.watch));
        const taskObj = {
          line,
          name: tName,
          executor: cfg.executor || '(command)',
          dependsOn: deps,
          cache,
          persistent,
          inputs,
          outputs,
          env: [],
          passThroughEnv: [],
          raw: JSON.stringify(cfg, null, 2),
        };
        tasks.push(taskObj);
        cacheRules.push({ line, name: tName, cache, inputs, outputs });
      }
    } else if (isNxRoot) {
      tool = 'Nx Workspace';
      schema = obj.$schema ? 'nx.json' : 'nx';
      if (obj.workspaceLayout && typeof obj.workspaceLayout === 'object') {
        for (const [k, v] of Object.entries(obj.workspaceLayout)) {
          workspaces.push({ line: findLine(lines, k), pattern: String(v), kind: k, scope: 'workspaceLayout', raw: `${k}: ${v}` });
        }
      }
      for (const [tName, cfg] of Object.entries(obj.targetDefaults || {})) {
        const line = findLine(lines, tName);
        const deps = Array.isArray(cfg.dependsOn) ? cfg.dependsOn.map((d) => (typeof d === 'string' ? d : (d.target || JSON.stringify(d)))) : [];
        const outputs = Array.isArray(cfg.outputs) ? cfg.outputs : [];
        const inputs = Array.isArray(cfg.inputs) ? cfg.inputs : [];
        const cache = cfg.cache !== false;
        const persistent = Boolean(cfg.continuous);
        tasks.push({
          line,
          name: tName,
          executor: cfg.executor || 'targetDefault',
          dependsOn: deps,
          cache,
          persistent,
          inputs,
          outputs,
          env: [],
          passThroughEnv: [],
          raw: JSON.stringify(cfg, null, 2),
        });
        cacheRules.push({ line, name: tName, cache, inputs, outputs });
      }
      for (const [nName, list] of Object.entries(obj.namedInputs || {})) {
        const line = findLine(lines, nName);
        const arr = Array.isArray(list) ? list.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))) : [String(list)];
        cacheRules.push({ line, name: `namedInput:${nName}`, cache: true, inputs: arr, outputs: [] });
        rows.push({
          index: rows.length + 1,
          line,
          name: nName,
          kind: 'cache',
          section: 'namedInputs',
          signature: `${arr.length} input pattern(s)`,
          badge: 'namedInput',
          risk: 'ok',
          errorCount: 0,
          warningCount: 0,
          raw: JSON.stringify(list, null, 2),
          findings: [],
          attrs: [
            { key: 'Named Input', value: nName },
            { key: 'Patterns', value: arr.join(', ') },
          ],
        });
      }
    } else {
      // Turborepo turbo.json (v1 pipeline or v2 tasks)
      tool = 'Turborepo';
      const taskMap = obj.tasks || obj.pipeline || {};
      schema = obj.tasks ? 'v2 (tasks)' : 'v1 (pipeline)';

      if (obj.pipeline && !obj.tasks) {
        addFinding('warning', 'schema', 'legacy-pipeline-key', findLine(lines, 'pipeline'), 'pipeline', 'Uses Turborepo v1 "pipeline" key. Turborepo v2 expects "tasks".');
      }

      for (const v of (Array.isArray(obj.globalEnv) ? obj.globalEnv : [])) {
        envVars.push({ line: findLine(lines, v), name: String(v), scope: 'globalEnv', kind: 'hashed' });
      }
      for (const v of (Array.isArray(obj.globalPassThroughEnv) ? obj.globalPassThroughEnv : [])) {
        envVars.push({ line: findLine(lines, v), name: String(v), scope: 'globalPassThroughEnv', kind: 'passthrough' });
      }

      for (const [tName, cfg] of Object.entries(taskMap)) {
        if (!cfg || typeof cfg !== 'object') continue;
        const line = findLine(lines, tName);
        const deps = Array.isArray(cfg.dependsOn) ? cfg.dependsOn.map(String) : [];
        const outputs = Array.isArray(cfg.outputs) ? cfg.outputs.map(String) : [];
        const inputs = Array.isArray(cfg.inputs) ? cfg.inputs.map(String) : [];
        const env = Array.isArray(cfg.env) ? cfg.env.map(String) : [];
        const passThroughEnv = Array.isArray(cfg.passThroughEnv) ? cfg.passThroughEnv.map(String) : [];
        const cache = cfg.cache !== false;
        const persistent = Boolean(cfg.persistent);
        tasks.push({
          line,
          name: tName,
          executor: 'turbo-task',
          dependsOn: deps,
          cache,
          persistent,
          inputs,
          outputs,
          env,
          passThroughEnv,
          raw: JSON.stringify(cfg, null, 2),
        });
        cacheRules.push({ line, name: tName, cache, inputs, outputs });
        for (const e of env) envVars.push({ line, name: e, scope: `task:${tName}`, kind: 'hashed' });
        for (const e of passThroughEnv) envVars.push({ line, name: e, scope: `task:${tName}`, kind: 'passthrough' });
      }
    }

    // Audit tasks
    const cycles = detectCycles(tasks);
    for (const t of tasks) {
      const rowFinds = [];
      if (cycles.has(t.name)) {
        addFinding('error', 'pipeline', 'task-dependency-cycle', t.line, t.name, `Task "${t.name}" participates in a cyclic dependsOn chain.`, rowFinds);
      }
      if (t.persistent && t.cache) {
        addFinding('error', 'cache', 'persistent-task-cached', t.line, t.name, `Persistent task "${t.name}" has cache enabled. Set "cache": false for long-running dev/watch tasks.`, rowFinds);
      }
      if (t.cache && BUILD_LIKE_RE.test(t.name.split('#').pop()) && t.outputs.length === 0 && /^build|compile|bundle$/i.test(t.name.split('#').pop())) {
        addFinding('warning', 'cache', 'build-missing-outputs', t.line, t.name, `Cacheable build task "${t.name}" declares no "outputs". Cached artifacts will not be restored.`, rowFinds);
      }
      if (t.outputs.some((o) => o === '**' || o === '**/*')) {
        addFinding('warning', 'cache', 'wildcard-cache-outputs', t.line, t.name, `Task "${t.name}" uses wildcard "**" in outputs, which can bloat the cache.`, rowFinds);
      }
      const errCount = rowFinds.filter((x) => x.severity === 'error').length;
      const warnCount = rowFinds.filter((x) => x.severity === 'warning').length;
      const badge = t.persistent ? 'persistent' : (t.cache ? 'cached' : 'no-cache');
      const risk = errCount ? `${errCount} error(s)` : (warnCount ? `${warnCount} warning(s)` : 'ok');
      const sig = `dependsOn: ${t.dependsOn.length ? t.dependsOn.join(', ') : '(none)'} | outputs: ${t.outputs.length}`;
      rows.push({
        index: rows.length + 1,
        line: t.line,
        name: t.name,
        kind: 'task',
        section: tool,
        signature: sig,
        badge,
        risk,
        errorCount: errCount,
        warningCount: warnCount,
        raw: t.raw,
        findings: rowFinds,
        attrs: [
          { key: 'Task / Target', value: t.name },
          { key: 'Executor', value: t.executor },
          { key: 'Depends On', value: t.dependsOn.length ? t.dependsOn.join(', ') : '(none)' },
          { key: 'Cache Enabled', value: t.cache ? 'true' : 'false' },
          { key: 'Persistent', value: t.persistent ? 'true' : 'false' },
          { key: 'Inputs', value: t.inputs.length ? t.inputs.join(', ') : '(default)' },
          { key: 'Outputs', value: t.outputs.length ? t.outputs.join(', ') : '(none)' },
          { key: 'Env / PassThrough', value: [...t.env, ...t.passThroughEnv.map((x) => `${x} (passThrough)`)].join(', ') || '(none)' },
        ],
      });
    }

    // Audit env vars
    for (const ev of envVars) {
      const rowFinds = [];
      if (ev.name === '*' || ev.name === '**') {
        addFinding('error', 'env', 'wildcard-env-passthrough', ev.line, `${ev.scope}:${ev.name}`, `Wildcard "${ev.name}" in ${ev.scope} disables strict env isolation and risks cache poisoning.`, rowFinds);
      } else if (SECRET_ENV_RE.test(ev.name)) {
        addFinding('warning', 'env', 'secret-env-exposed', ev.line, `${ev.scope}:${ev.name}`, `Sensitive variable "${ev.name}" declared in ${ev.scope}. Verify it is not leaked into build outputs.`, rowFinds);
      }
      const errCount = rowFinds.filter((x) => x.severity === 'error').length;
      const warnCount = rowFinds.filter((x) => x.severity === 'warning').length;
      rows.push({
        index: rows.length + 1,
        line: ev.line,
        name: ev.name,
        kind: 'env',
        section: ev.scope,
        signature: `${ev.kind} (${ev.scope})`,
        badge: ev.kind,
        risk: errCount ? `${errCount} error(s)` : (warnCount ? `${warnCount} warning(s)` : 'ok'),
        errorCount: errCount,
        warningCount: warnCount,
        raw: `${ev.scope}: "${ev.name}"`,
        findings: rowFinds,
        attrs: [
          { key: 'Variable', value: ev.name },
          { key: 'Scope', value: ev.scope },
          { key: 'Mode', value: ev.kind },
        ],
      });
    }
  }

  const findingErrors = findings.filter((f) => f.severity === 'error').length;
  const findingWarnings = findings.filter((f) => f.severity === 'warning').length;
  const cacheableCount = tasks.filter((t) => t.cache).length;

  return {
    meta: { tool, schema, fileName },
    totalLines,
    tasks,
    cacheRules,
    envVars,
    workspaces,
    findings,
    rows,
    stats: {
      rowCount: rows.length,
      taskCount: tasks.length,
      cacheableCount,
      envCount: envVars.length,
      workspaceCount: workspaces.length,
      findingErrors,
      findingWarnings,
    },
  };
}

function pathBase(name) {
  return String(name || 'project').replace(/\.json$/i, '');
}

function buildAuditMarkdown(entries) {
  const out = ['# Turborepo & Nx Config Audit', ''];
  for (const { fileName, parsed } of entries) {
    const s = parsed.stats;
    out.push(`## ${fileName}`);
    out.push('');
    out.push(`- **Tool:** ${parsed.meta.tool} (${parsed.meta.schema})`);
    out.push(`- **Tasks / Targets:** ${s.taskCount} (${s.cacheableCount} cacheable)`);
    out.push(`- **Env Variables:** ${s.envCount}`);
    out.push(`- **Workspace Entries:** ${s.workspaceCount}`);
    out.push(`- **Findings:** ${s.findingErrors} error(s), ${s.findingWarnings} warning(s)`);
    out.push('');
    if (parsed.findings.length) {
      out.push('### Findings');
      out.push('');
      out.push('| Severity | Rule | Line | Target | Message |');
      out.push('| --- | --- | ---: | --- | --- |');
      for (const f of parsed.findings) {
        out.push(`| ${f.severity.toUpperCase()} | \`${f.rule}\` | ${f.line} | \`${f.target}\` | ${f.message} |`);
      }
      out.push('');
    }
  }
  return out.join('\n');
}

function buildDiffMarkdown(leftName, leftParsed, rightName, rightParsed) {
  const lTasks = new Map(leftParsed.tasks.map((t) => [t.name, t]));
  const rTasks = new Map(rightParsed.tasks.map((t) => [t.name, t]));
  const all = Array.from(new Set([...lTasks.keys(), ...rTasks.keys()])).sort();
  const added = [];
  const removed = [];
  const changed = [];
  for (const name of all) {
    const l = lTasks.get(name);
    const r = rTasks.get(name);
    if (!l && r) added.push(r);
    else if (l && !r) removed.push(l);
    else if (l && r) {
      const ls = `${l.dependsOn.join(',')}|cache=${l.cache}|out=${l.outputs.join(',')}`;
      const rs = `${r.dependsOn.join(',')}|cache=${r.cache}|out=${r.outputs.join(',')}`;
      if (ls !== rs) changed.push({ name, left: ls, right: rs });
    }
  }
  const out = [
    `# Monorepo Config Diff: ${leftName} vs ${rightName}`,
    '',
    `- **${leftName}:** ${leftParsed.stats.taskCount} tasks, ${leftParsed.stats.envCount} env vars, ${leftParsed.stats.findingErrors} errors`,
    `- **${rightName}:** ${rightParsed.stats.taskCount} tasks, ${rightParsed.stats.envCount} env vars, ${rightParsed.stats.findingErrors} errors`,
    `- **Task Changes:** +${added.length} added, -${removed.length} removed, ~${changed.length} modified`,
    '',
  ];
  if (changed.length) {
    out.push('## Modified Tasks', '', '| Task | Baseline | Target |', '| --- | --- | --- |');
    for (const c of changed) out.push(`| \`${c.name}\` | \`${c.left}\` | \`${c.right}\` |`);
    out.push('');
  }
  if (added.length) {
    out.push('## Added Tasks', '', '| Task | Depends On | Cache |', '| --- | --- | --- |');
    for (const a of added) out.push(`| \`${a.name}\` | ${a.dependsOn.join(', ') || '(none)'} | ${a.cache} |`);
    out.push('');
  }
  if (removed.length) {
    out.push('## Removed Tasks', '', '| Task | Depends On | Cache |', '| --- | --- | --- |');
    for (const r of removed) out.push(`| \`${r.name}\` | ${r.dependsOn.join(', ') || '(none)'} | ${r.cache} |`);
    out.push('');
  }
  return out.join('\n');
}

function csvEsc(v) {
  const s = String(v == null ? '' : v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function buildInventoryCsv(parsed) {
  const lines = ['line,kind,name,section,badge,signature,errors,warnings'];
  for (const r of parsed.rows) {
    lines.push([
      r.line,
      csvEsc(r.kind),
      csvEsc(r.name),
      csvEsc(r.section),
      csvEsc(r.badge),
      csvEsc(r.signature),
      r.errorCount,
      r.warningCount,
    ].join(','));
  }
  return `${lines.join('\n')}\n`;
}

function buildInventoryMarkdown(parsed, fileName) {
  const out = [
    `# Monorepo Task & Cache Inventory: ${fileName}`,
    '',
    `Tool: ${parsed.meta.tool} (${parsed.meta.schema}) | Tasks: ${parsed.stats.taskCount} | Env Vars: ${parsed.stats.envCount} | Workspaces: ${parsed.stats.workspaceCount}`,
    '',
    '| Line | Kind | Name | Section | Details |',
    '| ---: | --- | --- | --- | --- |',
  ];
  for (const r of parsed.rows) {
    out.push(`| ${r.line} | ${r.kind} | \`${r.name}\` | ${r.section} | ${r.signature} |`);
  }
  out.push('');
  return out.join('\n');
}

module.exports = {
  parseMonorepoConfig,
  buildAuditMarkdown,
  buildDiffMarkdown,
  buildInventoryCsv,
  buildInventoryMarkdown,
};
