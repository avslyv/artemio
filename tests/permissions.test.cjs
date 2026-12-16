const test = require('node:test');
const assert = require('node:assert/strict');
const { CapturePermissions } = require('../src/main/permissions.cjs');
const harness = require('./helpers/workflow-harness.cjs');

test('macOS uses live permissions, prompts for microphone consent and opens screen recording settings', async () => {
  const statuses = { microphone: 'not-determined', screen: 'denied' };
  const prompts = [], settings = [];
  const permissions = new CapturePermissions({
    platform: 'darwin',
    systemPreferences: {
      getMediaAccessStatus: kind => statuses[kind],
      askForMediaAccess: async kind => { prompts.push(kind); statuses[kind] = 'granted'; },
    },
    shell: { openExternal: async url => settings.push(url) },
  });
  assert.deepEqual(permissions.status(), statuses);
  assert.deepEqual(prompts, []);
  await permissions.check('microphone');
  assert.deepEqual(prompts, ['microphone']);
  await permissions.check('screen');
  assert.match(settings[0], /Privacy_ScreenCapture$/);
  statuses.screen = 'granted';
  assert.deepEqual(permissions.status(), { microphone: 'granted', screen: 'granted' });
});

test('Windows uses microphone privacy settings and verifies an actual screen source', async () => {
  const settings = [];
  let captures = 0;
  const permissions = new CapturePermissions({
    platform: 'win32',
    systemPreferences: { getMediaAccessStatus: () => 'denied' },
    shell: { openExternal: async url => settings.push(url) },
    desktopCapturer: { getSources: async () => [{ thumbnail: { isEmpty: () => ++captures === 1 } }] },
  });
  assert.deepEqual(permissions.status(), { microphone: 'denied', screen: 'not-checked' });
  assert.equal(captures, 0);
  await permissions.check('microphone');
  assert.deepEqual(settings, ['ms-settings:privacy-microphone']);
  await permissions.check('screen');
  assert.equal(permissions.status().screen, 'check-failed');
  await permissions.check('screen');
  assert.equal(permissions.status().screen, 'available');
});

test('Linux can recover from a missing microphone or a canceled Wayland picker', async () => {
  let mic = 'no-device', captures = 0, selectScreen;
  const permissions = new CapturePermissions({
    platform: 'linux', wayland: true,
    checkLinuxMicrophone: async () => mic,
    desktopCapturer: { getSources: () => {
      captures++;
      return new Promise(resolve => { selectScreen = resolve; });
    } },
  });
  await permissions.check('microphone');
  assert.equal(permissions.status().microphone, 'no-device');
  mic = 'available';
  await permissions.check('microphone');
  assert.equal(permissions.status().microphone, 'available');

  const canceled = permissions.check('screen');
  assert.equal(permissions.status().screen, 'checking');
  await permissions.check('screen');
  assert.equal(captures, 1);
  selectScreen([]);
  await canceled;
  assert.equal(permissions.status().screen, 'check-failed');

  const selected = permissions.check('screen');
  selectScreen([{ thumbnail: { isEmpty: () => false } }]);
  await selected;
  assert.equal(permissions.status().screen, 'checked');
});

test('the first-run screen can be skipped and stays open if completion cannot be saved', async () => {
  let fail = true, saved;
  const app = harness({ fileSystem: {
    writeFile: async (_file, content) => {
      if (fail) throw new Error('test disk error');
      saved = JSON.parse(content);
    },
    readFile: async () => JSON.stringify(saved),
  } });
  app.electron.systemPreferences.getMediaAccessStatus = () => 'denied';
  app.run('permissionsOnboarding = true');
  const skip = () => app.run("action('finish-permissions-onboarding')");
  assert.equal((await skip()).permissionsOnboarding, true);
  assert.equal(app.run('preferences.permissionsOnboardingComplete'), false);

  fail = false;
  assert.equal((await skip()).permissionsOnboarding, false);
  const { preferences } = await app.run('historyStore.load({ applicationAudio })');
  assert.equal(preferences.permissionsOnboardingComplete, true);
});
