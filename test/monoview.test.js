'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {
  parseMonorepoConfig,
  buildAuditMarkdown,
  buildDiffMarkdown,
  buildInventoryCsv,
  buildInventoryMarkdown,
} = require('../src/monoview');
const { MonorepoViewModel } = require('../src/view');
const { editorHtml, csp } = require('../src/html');

const SAMPLES = path.join(__dirname, '..', 'samples');

describe('Turborepo & Nx Config Viewer parser', () => {
  it('parses turbo.json v2 and flags persistent cached task and wildcard env passthrough', () => {
    const buf = fs.readFileSync(path.join(SAMPLES, 'turbo.json'));
    const parsed = parseMonorepoConfig(buf, 'turbo.json');
    assert.equal(parsed.meta.tool, 'Turborepo');
    assert.equal(parsed.stats.taskCount, 4);
    assert.equal(parsed.stats.envCount, 5);
    assert.ok(parsed.stats.findingErrors >= 2);
    assert.ok(parsed.findings.some((f) => f.rule === 'persistent-task-cached'));
    assert.ok(parsed.findings.some((f) => f.rule === 'wildcard-env-passthrough'));
    assert.ok(parsed.findings.some((f) => f.rule === 'secret-env-exposed'));
  });

  it('parses nx.json with targetDefaults, namedInputs and workspaceLayout', () => {
    const buf = fs.readFileSync(path.join(SAMPLES, 'nx.json'));
    const parsed = parseMonorepoConfig(buf, 'nx.json');
    assert.equal(parsed.meta.tool, 'Nx Workspace');
    assert.equal(parsed.stats.taskCount, 2);
    assert.equal(parsed.stats.workspaceCount, 2);
    assert.equal(parsed.stats.findingErrors, 0);
  });

  it('parses project.json with targets and tags', () => {
    const buf = fs.readFileSync(path.join(SAMPLES, 'project.json'));
    const parsed = parseMonorepoConfig(buf, 'project.json');
    assert.equal(parsed.meta.tool, 'Nx Project');
    assert.equal(parsed.stats.taskCount, 2);
    assert.equal(parsed.stats.findingErrors, 0);
  });

  it('parses pnpm-workspace.yaml packages and catalog', () => {
    const buf = fs.readFileSync(path.join(SAMPLES, 'pnpm-workspace.yaml'));
    const parsed = parseMonorepoConfig(buf, 'pnpm-workspace.yaml');
    assert.equal(parsed.meta.tool, 'pnpm Workspace');
    assert.equal(parsed.stats.workspaceCount, 3);
    assert.equal(parsed.stats.findingErrors, 0);
  });

  it('produces zero findings for clean turbo.json', () => {
    const buf = fs.readFileSync(path.join(SAMPLES, 'clean.turbo.json'));
    const parsed = parseMonorepoConfig(buf, 'clean.turbo.json');
    assert.equal(parsed.stats.findingErrors, 0);
    assert.equal(parsed.stats.findingWarnings, 0);
  });

  it('detects cyclic task dependencies', () => {
    const cyc = JSON.stringify({ tasks: { a: { dependsOn: ['b'] }, b: { dependsOn: ['a'] } } });
    const parsed = parseMonorepoConfig(cyc, 'turbo.json');
    assert.ok(parsed.findings.some((f) => f.rule === 'task-dependency-cycle'));
  });

  it('filters and paginates via MonorepoViewModel', () => {
    const buf = fs.readFileSync(path.join(SAMPLES, 'turbo.json'));
    const parsed = parseMonorepoConfig(buf, 'turbo.json');
    const vm = new MonorepoViewModel(parsed, 'turbo.json', buf.length);
    assert.equal(vm.totalCount(), 9);
    assert.equal(vm.setFilter({ kind: 'task' }), 4);
    assert.equal(vm.setFilter({ text: 'STRIPE' }), 1);
    assert.equal(vm.rows(0, 10)[0].name, 'STRIPE_API_KEY');
    assert.ok(vm.detail(1).attrs.length >= 5);
  });

  it('builds Markdown audit, diff, CSV and Markdown inventory', () => {
    const p1 = parseMonorepoConfig(fs.readFileSync(path.join(SAMPLES, 'turbo.json')), 'turbo.json');
    const p2 = parseMonorepoConfig(fs.readFileSync(path.join(SAMPLES, 'clean.turbo.json')), 'clean.turbo.json');
    const audit = buildAuditMarkdown([{ fileName: 'turbo.json', parsed: p1 }]);
    assert.ok(audit.includes('persistent-task-cached'));
    const diff = buildDiffMarkdown('turbo.json', p1, 'clean.turbo.json', p2);
    assert.ok(diff.includes('Modified Tasks'));
    assert.ok(diff.includes('Removed Tasks'));
    const csv = buildInventoryCsv(p1);
    assert.ok(csv.startsWith('line,kind,name,section,badge,signature,errors,warnings'));
    const invMd = buildInventoryMarkdown(p1, 'turbo.json');
    assert.ok(invMd.includes('# Monorepo Task & Cache Inventory: turbo.json'));
  });

  it('enforces strict CSP in webview HTML', () => {
    const html = editorHtml({ cspSource: 'vscode-webview://x', script: 's.js', styleUri: 's.css', title: 'turbo.json', nonce: 'abc' });
    assert.ok(html.includes(csp('vscode-webview://x', 'abc')));
    assert.ok(html.includes("default-src 'none'"));
  });
});
