window.createArtemioRecordingView = function createRecordingView({ $, t, getLocale, getState }) {
  const { count, formatShortcut } = ArtemioI18n;
  const { labelButton, setPressed } = window.ArtemioControls;
  const listen = $('listen');
  const sessionButton = $('session-toggle');
  const microphone = $('me-meter');
  const computer = $('pc-meter');
  const lastSignal = new Map([['Me', 0], ['Computer', 0]]);
  const threshold = 0.032;
  const recentMs = 1800;

  function listenTitle(snapshot, now) {
    if (!snapshot.listening) {
      const shortcut = snapshot.preferences?.shortcuts?.listen;
      const title = t('Listen');
      return shortcut ? title + ' · ' + formatShortcut(shortcut, snapshot).replaceAll('+', '–') : title;
    }
    const elapsed = (snapshot.session.listenedMs || 0) + now - (snapshot.captureStartedAt || now);
    const seconds = Math.max(0, Math.floor(elapsed / 1000));
    const duration = [Math.floor(seconds / 60), String(seconds % 60).padStart(2, '0')].join(':');
    return t('Listening · {duration} · click to pause', { duration });
  }

  function status(snapshot, now) {
    if (snapshot.audioBusy) return snapshot.audioStatus;
    if (snapshot.pendingAudio) {
      const segments = count(getLocale(), snapshot.pendingAudio, 'audio segments');
      return t('Transcribing {segments}…', { segments });
    }
    if (!snapshot.listening) {
      const total = snapshot.session?.transcriptGroups.length;
      return total
        ? t('Listening stopped · {segments}', { segments: count(getLocale(), total, 'segments') })
        : t('Start Listen to follow the transcript here.');
    }
    const sources = [];
    for (const [source, at] of lastSignal) {
      if (now - at < recentMs) sources.push(t(source === 'Me' ? 'microphone' : 'computer audio'));
    }
    if (!sources.length) return t('Listening · waiting for speech…');
    return t('Hearing {sources}…', { sources: sources.join(' + ') });
  }

  function refresh(snapshot) {
    if (!snapshot) return;
    const now = Date.now();
    const parts = [status(snapshot, now)];
    if (snapshot.listening) {
      if (snapshot.browserMicrophoneWaiting) parts.push(t('Connecting to the browser microphone…'));
      parts.push(snapshot.audioProcessingStatus);
    }
    $('capture-status').textContent = parts.filter(Boolean).join(' · ');
    listen.title = listenTitle(snapshot, now);
  }

  function render(snapshot) {
    const { audioBusy, sessionRunning, listening, requesting, preferences } = snapshot;
    const resume = snapshot.live && sessionRunning;
    const sessionText = t(audioBusy ? 'Starting…' : resume ? 'Resume recording' : sessionRunning ? 'End session' : 'Start session');
    const shortcut = formatShortcut(preferences.shortcuts?.sessionToggle, snapshot);
    sessionButton.disabled = audioBusy || (requesting && snapshot.live?.phase !== 'connected');
    sessionButton.title = shortcut ? sessionText + ' · ' + shortcut : sessionText;
    setPressed(sessionButton, Boolean(sessionRunning && !resume), $('session-play'), $('session-stop'));
    sessionButton.querySelector('span').textContent = sessionText;
    $('session-signal').hidden = !listening;
    $('meters').hidden = !listening;

    let action = sessionRunning ? 'Resume recording' : 'Listen';
    if (listening) action = 'Pause';
    if (audioBusy) action = 'Starting…';
    const label = t(action);
    listen.disabled = audioBusy;
    listen.hidden = !(sessionRunning || listening || audioBusy);
    listen.classList.toggle('loading', audioBusy);
    listen.classList.toggle('active', listening);
    listen.querySelector('span').textContent = label;
    labelButton(listen, label);

    let title = listening ? 'Listening…' : 'Ready to listen';
    let hint = 'Speak or play a video. The transcript updates after a brief pause.';
    if (audioBusy) {
      const remote = preferences.speechToText === 'codex';
      title = remote ? 'Starting Codex dictation…' : 'Starting on-device transcription…';
      hint = remote ? 'Artёmio is connecting to Codex and opening the audio inputs.' : 'Loading the speech model and opening your audio inputs.';
    }
    $('transcript-empty-title').textContent = t(title);
    $('transcript-empty-hint').textContent = t(hint);
    refresh(snapshot);
  }

  function onLevel({ source, value }) {
    const input = source === 'Me' ? microphone : computer;
    input.value = value;
    $('session-meter').value = Math.max(microphone.value, computer.value);
    if (value > threshold) lastSignal.set(source, Date.now());
    refresh(getState());
  }

  return { render, onLevel };
};
