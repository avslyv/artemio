window.createArtemioAudioCheckView = function createAudioCheckView({ $, act, t, getState }) {
  let audioCheckPending = false;
  let audioCheckId = 0;
  let micKey, computerKey;
  const checks = new Map();

  function showInputs(s) {
    const button = $('input-status');
    if (!button) return;
    const browser = s.preferences?.microphoneBrowser;
    const key = JSON.stringify([s.microphone, browser, s.permissions?.microphone]);
    if (key !== micKey) { micKey = key; checks.delete('Me'); }
    if (s.audioPid !== computerKey) { computerKey = s.audioPid; checks.delete('Computer'); }
    button.hidden = !!(s.listening || s.live);
    button.disabled = !!(s.audioBusy || s.requesting || audioCheckPending);
    button.title = t('Check audio');
    for (const [source, id, label] of [['Me', 'mic-ready', 'Mic'], ['Computer', 'pc-ready', 'Computer']]) {
      const row = $(id);
      const mic = source === 'Me';
      const denied = mic && ['denied', 'restricted', 'not-determined'].includes(s.permissions?.microphone);
      const status = mic && browser ? 'Via browser' : denied ? 'No access' : checks.get(source) || 'Not tested';
      row.dataset.ready = String(status === 'Signal detected');
      row.textContent = t(label) + ' · ' + t(status);
    }
    button.title = [button.title, $('mic-ready').textContent, $('pc-ready').textContent].join(', ');
    button.setAttribute('aria-label', button.title);
  }

  function renderAudioCheckChannel({ source, phase, level = 0, heard = false, detail = '' }) {
    const inputState = phase === 'unavailable' ? 'Unavailable' : phase !== 'checking' ? 'Testing'
      : heard || checks.get(source) === 'Signal detected' ? 'Signal detected' : 'No signal';
    checks.set(source, inputState);
    if (getState()) showInputs(getState());
    const row = $(source === 'Me' ? 'audio-check-mic' : 'audio-check-computer');
    const status = phase === 'unavailable' ? 'Unavailable' : phase === 'checking'
      ? (heard ? 'Signal detected' : 'No signal detected') : 'Opening input…';
    row.querySelector('meter').value = level;
    row.dataset.heard = String(heard && phase !== 'unavailable');
    const text = row.querySelector('[role="status"]');
    if (text.textContent !== t(status)) text.textContent = t(status);
    const hint = row.querySelector('.hint');
    hint.hidden = !detail;
    hint.textContent = detail;
  }

  async function startAudioCheck() {
    const id = ++audioCheckId;
    audioCheckPending = true;
    $('audio-check-open').disabled = $('audio-check-repeat').disabled = true;
    $('audio-check-error').hidden = true;
    for (const source of ['Me', 'Computer']) renderAudioCheckChannel({ source });
    const result = await act('check-audio', id);
    if (id !== audioCheckId) return;
    audioCheckPending = false;
    for (const [source, value] of checks) if (value === 'Testing') checks.delete(source);
    if (getState()) showInputs(getState());
    $('audio-check-open').disabled = !!(getState()?.audioBusy || getState()?.requesting);
    $('audio-check-repeat').disabled = false;
    const dialog = $('audio-check-dialog');
    if (!dialog.open) return;
    if (result.ok && result.value === false) dialog.close();
    if (!result.ok) {
      for (const source of ['Me', 'Computer']) renderAudioCheckChannel({ source, phase: 'unavailable' });
      $('audio-check-error').textContent = result.error;
      $('audio-check-error').hidden = false;
    }
  }

  $('audio-check-open').onclick = () => {
    const snapshot = getState();
    if (audioCheckPending || snapshot?.listening || snapshot?.audioBusy || snapshot?.requesting) return;
    $('audio-check-dialog').showModal();
    void startAudioCheck();
  };
  if ($('input-status')) $('input-status').onclick = () => $('audio-check-open').onclick();
  $('audio-check-repeat').onclick = startAudioCheck;
  $('audio-check-dialog').onclose = () => { if (audioCheckPending) void act('stop-audio-check'); };

  window.artemio.onAudioCheck?.(channel => {
    if (audioCheckPending && channel.id === audioCheckId && $('audio-check-dialog').open) {
      $('audio-check-repeat').disabled = false;
      renderAudioCheckChannel(channel);
    }
  });

  return {
    render(snapshot) {
      showInputs(snapshot);
      $('audio-check-open').hidden = !!snapshot.listening;
      $('audio-check-open').disabled = snapshot.audioBusy || snapshot.requesting || audioCheckPending;
      $('audio-check-hint').textContent = t(snapshot.preferences?.microphoneBrowser
        ? 'Play a sound on your computer. The browser extension opens the microphone when you start recording.'
        : 'Speak into the microphone and play a sound on your computer.');
    },
  };
};
