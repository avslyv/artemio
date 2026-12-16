// Run with node_modules/.bin/electron tests/smoke/text-selection.cjs on macOS.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, nativeTheme, screen } = require('electron');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'artemio-text-selection-'));
process.env.ARTEMIO_DATA_DIR = dataDir;
process.argv.push('--ui-fixture');
require('../../src/main/index.cjs');

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(callback) {
  for (let attempt = 0; attempt < 160; attempt++) {
    const result = await callback();
    if (result) return result;
    await pause(25);
  }
  throw new Error('Timed out waiting for the chat fixture');
}

async function smoke() {
  const panel = await waitFor(() => BrowserWindow.getAllWindows().find(win =>
    win.isVisible() && win.webContents.getURL().endsWith('/panel/index.html')));
  const web = panel.webContents;
  const ui = source => web.executeJavaScript(source);
  const bounds = panel.getBounds();
  const area = screen.getDisplayMatching(bounds).workArea;
  panel.setBounds({
    x: area.x + 30, y: area.y + 30, width: bounds.width, height: Math.min(600, area.height - 60),
  });
  const question = await waitFor(() => ui(`(() => {
    if (document.getElementById('panel-conversation').inert) return;
    return document.querySelector('#messages .message.user .text')?.innerText.trim();
  })()`));
  const field = "document.getElementById('question')";
  await ui('document.activeElement?.blur(); getSelection().removeAllRanges(); document.fonts.ready');
  assert.equal(await ui(field + ".matches(':placeholder-shown')"), true);
  const { x, y, width, height } = await ui(field + '.getBoundingClientRect().toJSON()');
  const clip = {
    x: Math.ceil(x), y: Math.ceil(y), width: Math.floor(width) - 1, height: Math.floor(height) - 1,
  };
  async function composerPixels() {
    // A media query or selection can change before Chromium presents the frame.
    await ui('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done())))');
    return (await web.capturePage(clip)).toBitmap();
  }
  for (const theme of ['light', 'dark']) {
    nativeTheme.themeSource = theme;
    await waitFor(() => ui("matchMedia('(prefers-color-scheme: " + theme + ")').matches"));
    await ui('getSelection().removeAllRanges()');
    const before = await composerPixels();
    web.selectAll();
    await waitFor(async () => (await ui('String(getSelection())')).includes(question));
    const after = await composerPixels();
    assert.ok(after.equals(before), 'The empty composer was highlighted in the ' + theme + ' theme');
  }

  await ui('getSelection().removeAllRanges(); ' + field + '.focus()');
  const text = 'Text entered in the composer';
  await web.insertText(text);
  assert.equal(await ui(field + '.value'), text);
  web.selectAll();
  await waitFor(() => ui(field + '.selectionEnd === ' + text.length));
  assert.equal(await ui(field + '.selectionStart'), 0);
  console.log('Selecting chat does not highlight the empty composer. Entered text remains selectable.');
}

function finish(code) {
  fs.rmSync(dataDir, { recursive: true, force: true });
  app.exit(code);
}

app.whenReady().then(smoke).then(() => finish(0), error => {
  console.error(error);
  finish(1);
});
