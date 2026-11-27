'use strict';
module.exports = {
  prefix: 'zovoMonoview',
  triesKey: 'zovoMonoview.proTrial',
  slot: '#protools',
  tools: [
    { id: 'auditMonorepoConfig', title: 'Audit Turborepo & Nx config', command: 'zovoMonoview.auditMonorepoConfig' },
    { id: 'diffMonorepoConfigs', title: 'Compare two monorepo configs', command: 'zovoMonoview.diffMonorepoConfigs' },
    { id: 'exportTaskInventory', title: 'Export task & cache inventory', command: 'zovoMonoview.exportTaskInventory' },
  ],
};
