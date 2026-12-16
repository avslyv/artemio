const fs = require('node:fs');
const { parseHTML } = require('linkedom');

const panelPath = require.resolve('../../src/renderer/panel/index.html');
const markup = fs.readFileSync(panelPath, 'utf8');

module.exports = function createPanelDOM() {
  return parseHTML(markup);
};
