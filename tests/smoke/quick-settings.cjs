// Run with node_modules/.bin/electron tests/smoke/quick-settings.cjs on macOS.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, screen } = require('electron');
const { readHistory } = require('../../src/main/history-database.cjs');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'artemio-quick-settings-'));
process.env.ARTEMIO_DATA_DIR = dataDir;
app.commandLine.appendSwitch('disable-http-cache');
process.argv.push('--ui-fixture');
require('../../src/main/index.cjs');

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(callback, message = 'Timed out waiting for the panel') {
  for (let attempt = 0; attempt < 160; attempt++) {
    const result = await callback();
    if (result) return result;
    await pause(25);
  }
  throw new Error(message);
}

async function smoke() {
  const panel = await waitFor(() => BrowserWindow.getAllWindows().find(win =>
    win.isVisible() && win.webContents.getURL().endsWith('/panel/index.html')));
  const ui = source => panel.webContents.executeJavaScript(source);
  await waitFor(() => ui("document.getElementById('model-label').textContent.includes('6.1')"));
  // The panel now opens at full height. Start smaller to exercise expansion
  // and restoration during the rapid toggle sequence.
  const expanded = panel.getBounds();
  panel.setBounds({ ...expanded, height: 320 });
  await waitFor(() => ui('innerHeight === 320'), 'Panel did not reach the test height');
  const start = panel.getBounds();
  const heights = [start.height];
  const recordResize = () => {
    const height = panel.getBounds().height;
    if (height !== heights.at(-1)) heights.push(height);
  };
  panel.on('resize', recordResize);
  const result = await ui(`(async () => {
    const quick = document.getElementById('quick-settings');
    const toggle = document.getElementById('quick-toggle');
    const microphone = document.getElementById('quick-mic');
    const frames = [];
    function sample() {
      if (!quick.getClientRects().length || getComputedStyle(quick).visibility !== 'visible') return;
      if (microphone.getBoundingClientRect().bottom > quick.getBoundingClientRect().bottom) frames.push(innerHeight);
    }
    let active = true;
    function monitor() {
      sample();
      if (active) requestAnimationFrame(monitor);
    }
    monitor();
    for (let i = 0; i < 13; i++) {
      toggle.click();
      await new Promise(resolve => setTimeout(resolve, 16));
    }
    await new Promise(resolve => setTimeout(resolve, 400));
    active = false;
    return { open: !quick.hidden, clippedHeights: [...new Set(frames)] };
  })()`);
  assert.deepEqual(result, { open: true, clippedHeights: [] });
  assert.deepEqual(heights, [start.height, expanded.height], 'Quick settings should expand the panel only once');
  panel.off('resize', recordResize);

  // Synthetic mouse events bypass Electron's native drag regions, which follow DOM order.
  assert.ok(await ui(`(() => {
    const quit = document.getElementById('quick-quit');
    quit.scrollIntoView({ block: 'end', behavior: 'instant' });
    const { left, top, width, height } = quit.getBoundingClientRect();
    const stack = document.elementsFromPoint(left + width / 2, top + height / 2);
    return stack[0] === quit && !stack.some(element =>
      getComputedStyle(element).webkitAppRegion === 'drag' &&
      (quit.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING));
  })()`), 'The center of Quit must remain outside native window drag regions');

  const slider = await ui(`(() => {
    const input = document.getElementById('quick-opacity');
    input.scrollIntoView({ block: 'nearest' });
    const { left, right, top, height } = input.getBoundingClientRect();
    return { left, right, y: Math.round(top + height / 2) };
  })()`);
  panel.focus();
  // Physical mouse moves with no buttons down can release Chromium's
  // synthetic drag early. Send only the test's events during this gesture.
  panel.setIgnoreMouseEvents(true);
  const moveSlider = (type, fraction) => panel.webContents.sendInputEvent({
    type, button: 'left', clickCount: 1,
    modifiers: type === 'mouseUp' ? [] : ['leftbuttondown'],
    x: Math.round(slider.left + (slider.right - slider.left) * fraction), y: slider.y,
  });
  const savedOpacity = () => ui('artemio.snapshot().then(state => state.preferences.panelOpacity)');
  const opacity = () => Math.round(panel.getOpacity() * 100);
  moveSlider('mouseDown', 0.98);
  for (const fraction of [0.3, 0.65]) {
    const previous = await ui("Number(document.getElementById('quick-opacity').value)");
    moveSlider('mouseMove', fraction);
    const value = await waitFor(async () => {
      const current = await ui("Number(document.getElementById('quick-opacity').value)");
      return current !== previous && current;
    }, `The opacity slider did not move from ${previous}% toward ${fraction * 100}% of the track`);
    assert.equal(await ui("document.getElementById('opacity-value').textContent"), `${value}%`);
    await waitFor(() => opacity() === value, `Window opacity stayed at ${opacity()}% while dragging to ${value}%`);
    assert.equal(await savedOpacity(), 100);
  }
  const finalOpacity = opacity();
  moveSlider('mouseUp', 0.65);
  await waitFor(async () => (await savedOpacity()) === finalOpacity);
  panel.setIgnoreMouseEvents(false);
  assert.equal(opacity(), finalOpacity);
  await waitFor(() => readHistory(dataDir)?.preferences?.panelOpacity === finalOpacity,
    'The final opacity was not written to history');

  await ui("document.getElementById('quick-toggle').click()");
  await waitFor(() => panel.getBounds().height === start.height);

  const area = screen.getDisplayMatching(start).workArea;
  const edge = { ...start, height: 260, y: area.y + area.height - 260 };
  panel.setBounds(edge);
  const toggle = "document.getElementById('quick-toggle').click()";
  const visible = "!document.getElementById('quick-settings').hidden";
  await ui(toggle);
  await waitFor(() => ui(visible));
  assert.equal(opacity(), finalOpacity);
  const opened = panel.getBounds();
  assert.ok(opened.y >= area.y && opened.y + opened.height <= area.y + area.height, JSON.stringify(opened));
  assert.ok(await ui(`(() => {
    const menu = document.getElementById('quick-settings');
    const { right, bottom } = menu.getBoundingClientRect();
    return menu.contains(document.elementFromPoint(right - 25, bottom - 8));
  })()`));
  await ui(toggle);
  await waitFor(() => panel.getBounds().height === edge.height);
  assert.deepEqual(panel.getBounds(), edge);
  console.log('Quick settings fit during rapid clicks, preview opacity while dragging, and restore the original size at the screen edge.');
}

app.whenReady().then(smoke).then(() => finish(0), error => {
  console.error(error);
  finish(1);
});

function finish(code) {
  fs.rmSync(dataDir, { recursive: true, force: true });
  app.exit(code);
}
