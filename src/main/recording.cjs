const { app, desktopCapturer, dialog, net, shell, systemPreferences } = require('electron');
const path = require('node:path');
const { findProvider } = require('../providers/catalog.cjs');
const { linkedChatProvider } = require('../providers/chat-routing.cjs');
const { randomUUID } = require('node:crypto');
const { CapturePermissions } = require('./permissions.cjs');
const { textMessage } = require('../shared/i18n.js');
const { UiError, withNotice, errorNotice, audioErrorNotice } = require('../shared/errors.cjs');
const { checkAudio } = require('../speech/audio-check.cjs');
const { SpeechModel, LOCAL_ENGINES, localEngine, modelName } = require('../speech/speech-model.cjs');
const { isSpeechFiller } = require('../conversation/speech-content.cjs');
const { suppressTranscriptEcho } = require('../conversation/transcript-echo.cjs');

const { codexLaunches } = require('../providers/codex/profiles.cjs');
const { AudioPipeline } = require('../speech/pipeline.cjs');
const { SegmentJournal } = require('../speech/segment-journal.cjs');
const { BrowserMicrophone, BROWSER_MICROPHONE_APPS } = require('../speech/browser-microphone.cjs');
const { createDictation } = require('../providers/codex/dictation.cjs');
const { createSpeechCompletion } = require('./speech-completion.cjs');

function createRecording(environment, parts) {
  const { applicationAudio, appDataDir, captureBinary, captureLaunch, dataDir, linux, macOS, python, root, runFile, uiFixture, wayland, windows, tinyAsrWorker } = environment;
  const answersState = parts.answers.state;
  const attachmentsState = parts.attachments.state;
  const lifecycleState = parts.lifecycle.state;
  const presentationState = parts.presentation.state;
  const providersState = parts.providers.state;
  const recordingState = parts.recording.state;
  const sessionsState = parts.sessions.state;
  const settingsState = parts.settings.state;
  const windowsState = parts.windows.state;
  const speechCompletion = createSpeechCompletion(parts);

  Object.assign(recordingState, {
    permissionsOnboarding: false,
    finishingPermissions: false,
    audio: undefined,
    speechModels: {},
    audioBusy: false,
    listening: false,
    stoppingRecording: false,
    sessionRunning: false,
    microphone: '',
    audioPid: '',
    audioCheck: undefined,
    audioProcessingStatus: '',
    audioStatus: idleAudioStatus(),
    captureStartedAt: null,
  });

  const capturePermissions = new CapturePermissions({
    platform: process.platform, wayland, systemPreferences, desktopCapturer, shell,
    checkLinuxMicrophone: async () => {
      const { stdout } = await runFile(captureBinary, [...captureLaunch.args, '--check-microphone', recordingState.microphone], {
        timeout: 15000, env: { ...process.env, ...captureLaunch.env },
      });
      return JSON.parse(stdout).status;
    },
  });

  const audioFailure = value => audioErrorNotice(value, macOS);

  const pendingAudio = () => recordingState.audio?.pendingCount ?? recordingState.audio?.pending.size ?? 0;

  function speechEngine(preferences = settingsState.preferences) {
    return preferences.microphoneBrowser ? 'gigaam' : preferences.speechToText;
  }

  function idleAudioStatus() {
    return speechEngine() === 'codex' ? 'Codex dictation' : modelName(speechEngine());
  }
  const selectedSpeechModel = () => settingsState.preferences.microphoneBrowser ? undefined : recordingState.speechModels[localEngine(speechEngine())];

  function setupBrowserMicrophone(force) {
    const browser = settingsState.preferences.microphoneBrowser;
    if (browser && !recordingState.listening && !recordingState.audioBusy) return recordingState.browserMicrophone?.setup(browser, force);
  }

  function stopAudioCheck() {
    recordingState.audioCheck?.controller.abort();
    return recordingState.audioCheck?.completion;
  }

  async function runAudioCheck(id) {
    if (lifecycleState.quitting || recordingState.listening || recordingState.audioBusy || answersState.requesting) return false;
    const previous = stopAudioCheck();
    const controller = new AbortController();
    const completion = Promise.resolve(previous).then(() => {
      if (controller.signal.aborted) return;
      const permission = capturePermissions.microphoneStatus();
      let microphoneProblem = '';
      if (settingsState.preferences.microphoneBrowser) microphoneProblem = 'The browser extension opens the microphone when you start recording.';
      else if (macOS && permission !== 'granted') microphoneProblem = 'Allow Artёmio microphone access in System Settings → Privacy & Security → Microphone, then reopen the app.';
      else if (windows && ['denied', 'restricted'].includes(permission)) microphoneProblem = 'Allow desktop apps to access the microphone in Windows Settings → Privacy & security → Microphone.';
      return checkAudio({
        helper: captureBinary, captureLaunch, microphone: recordingState.microphone, pid: recordingState.audioPid,
        microphoneProblem, signal: controller.signal,
        onUpdate: ({ error, ...channel }) => {
          if (!lifecycleState.quitting && !windowsState.win.isDestroyed()) {
            const detail = error && parts.presentation.showMessage(audioErrorNotice(error, macOS, 'Check this audio device and its permissions, then try again.'));
            windowsState.win.webContents.send('audio-check', { ...channel, id, detail });
          }
        },
      });
    }).finally(() => {
      if (recordingState.audioCheck?.controller === controller) recordingState.audioCheck = null;
    });
    recordingState.audioCheck = { controller, completion };
    await completion;
    return !controller.signal.aborted;
  }

  function recordSegment(item) {
    const text = item.text.trim();
    if (!text || isSpeechFiller(text, item.voicedDuration)) return;
    const session = parts.sessions.sessionById(item.sessionId);
    if (!session) return;
    const { source, speaker, at, duration, seconds } = item;
    const entry = { id: randomUUID(), source, speaker, text, at, duration, seconds, engine: item.engine || 'parakeet' };
    if (Number.isFinite(item.speechEndedAt)) entry.speechEndedAt = item.speechEndedAt;
    if (item.duringVoicePlayback) entry.duringVoicePlayback = true;
    function setText(line, raw) {
      line.text = parts.materials.correctSpeech(session, raw);
      if (line.text !== raw) line.originalText = raw;
      else delete line.originalText;
    }
    setText(entry, text);
    if (settingsState.preferences.echoSuppression && suppressTranscriptEcho(session, entry, setText)) return;
    const { transcript } = session;
    if (session.id !== sessionsState.activeId) parts.persistence.historyStore.markChanged(session);
    transcript.push(entry);
    recordingState.audio.trackSpeaker?.(session.id, entry);
    // Keep ties in delivery order, including late arrivals from a previous Listen run.
    transcript.sort((left, right) => left.at - right.at);
    if (!item.recovered) {
      speechCompletion.receive({ ...item, text: entry.text }, true);
      parts.screenContext.record(session, entry, item);
      parts.answers.queueTranscript(session.id, entry.id, item);
      if (!entry.duringVoicePlayback) parts.tracker.schedule(session);
    }
    parts.persistence.save();
    parts.presentation.update();
  }

  let captureRevision = 0, lastRestart = -Infinity;

  async function restartCapture(sessionId) {
    const revision = captureRevision;
    // Do not recover a WAV that an earlier recognition job could still commit.
    await recordingState.audio.drain();
    if (revision !== captureRevision || uiFixture || lifecycleState.quitting ||
        !sessionId || sessionsState.activeId !== sessionId || !recordingState.sessionRunning ||
        recordingState.audioBusy || recordingState.listening || recordingState.permissionsOnboarding ||
        answersState.requesting || answersState.busy || parts.live.liveStatus() ||
        Date.now() - lastRestart < 60_000) return;
    lastRestart = Date.now();
    void recoverPendingAudio();
    await parts.actions.action('listen');
  }

  function recordingChanged(listening) {
    captureRevision++;
    recordingState.stoppingRecording = false;
    if (listening) {
      recordingState.captureStartedAt ||= Date.now();
    } else {
      parts.answers.resetAutoReply();
      recordingState.audioProcessingStatus = '';
      if (recordingState.captureStartedAt) {
        const session = parts.sessions.active();
        session.listenedMs = (session.listenedMs || 0) + Date.now() - recordingState.captureStartedAt;
        recordingState.captureStartedAt = null;
      }
    }
    recordingState.listening = listening;
    recordingState.audioStatus = listening ? recordingState.audio.engineLabel() : idleAudioStatus();
    if (!lifecycleState.quitting) void parts.persistence.flush();
    parts.presentation.update();
  }

  function bindRecordingEvents() {
    recordingState.audio.on('status', value => { recordingState.audioStatus = value; parts.presentation.update(); });
    recordingState.audio.on('processing', value => { recordingState.audioProcessingStatus = value; parts.presentation.update(); });
    recordingState.audio.on('pending', () => {
      parts.answers.sendAutomaticReply();
      parts.presentation.update();
    });
    recordingState.audio.on('voice', parts.presentation.update);
    recordingState.audio.on('microphone-status', parts.presentation.update);
    recordingState.audio.on('voice-problem', value => parts.presentation.report(value, 'Could not speak the answer. Check your audio output and try again.'));
    recordingState.audio.on('speech', parts.answers.onSpeech);
    recordingState.audio.on('speech', speechCompletion.onSpeech);
    recordingState.audio.on('speech-preview', speechCompletion.receive);
    recordingState.audio.on('listening', recordingChanged);
    recordingState.audio.on('capture-crashed', sessionId => {
      void restartCapture(sessionId).catch(parts.presentation.report);
    });
    recordingState.audio.on('stopping', () => {
      // Disarm automatic microphone recovery before waiting for native shutdown.
      recordingState.stoppingRecording = true;
      if (!lifecycleState.quitting) void parts.persistence.flush();
    });
    recordingState.audio.on('level', value => {
      if (!lifecycleState.quitting && windowsState.win && !windowsState.win.isDestroyed()) windowsState.win.webContents.send('level', value);
    });
    recordingState.audio.on('problem', value => { recordingState.audioBusy = false; parts.presentation.report(audioFailure(value)); });
    recordingState.audio.on('transcript', recordSegment);
  }

  async function handlePermissions(payload, name) {
    if (name === 'permissions' && attachmentsState.capturing) throw new Error('Wait until screen capture or sending finishes.');
    const check = capturePermissions.check(name === 'permissions' ? 'screen' : 'microphone');
    parts.presentation.update();
    try {
      await check;
      if (name === 'permissions' && parts.screenContext.enabled()) parts.screenContext.refresh();
    }
    finally { parts.presentation.update(); }
    return parts.presentation.snapshot();
  }

  function microphonePermission(browser) {
    const status = capturePermissions.microphoneStatus();
    if (windows && (status === 'restricted' || status === 'denied')) {
      throw new Error('Allow desktop apps to access the microphone in Windows Settings → Privacy & security → Microphone.');
    }
    if (!macOS || browser || status === 'granted') return;
    recordingState.audioStatus = 'Waiting for access to the microphone…';
    parts.presentation.update();
    const deny = () => {
      throw new Error('Allow Artёmio in System Settings → Privacy & Security → Microphone, then reopen the app.');
    };
    if (status !== 'not-determined') deny();
    // macOS attributes this request to the bundled application.
    return Promise.resolve(systemPreferences.askForMediaAccess('microphone')).then(granted => {
      if (!granted) deny();
    });
  }

  function nextSpeaker(transcript) {
    let candidate = 1;
    for (const { speaker } of transcript) {
      if (Number.isInteger(speaker) && speaker >= candidate) candidate = speaker + 1;
    }
    return candidate;
  }

  const actions = {
    'check-audio': async (payload) => { return runAudioCheck(payload); },
    'stop-audio-check': async () => { await stopAudioCheck(); return parts.presentation.snapshot(); },
    'toggle-session': async () => {
      if(recordingState.audioBusy || answersState.requesting) return parts.presentation.snapshot();
      if(recordingState.listening || recordingState.sessionRunning) await parts.actions.action('end-session');
      else {
        await parts.actions.action('listen');
        if (!parts.panelLayout.state.mini) parts.panelLayout.setCompact(false);
        parts.windows.showWindow({focus:false});
      }
      return parts.presentation.snapshot();
    },
    'end-session': async () => {
      if(answersState.requesting || recordingState.audioBusy) throw new Error('Wait for the current operation to finish, then end the session.');
      const wasRunning = recordingState.sessionRunning || recordingState.listening;
      parts.answers.clearAutoReply();
      answersState.requesting=true;parts.presentation.update();
      try {
        await recordingState.audio.stop();
        await recordingState.audio.drain();
        const session = parts.sessions.active();
        recordingState.sessionRunning = false;
        session.endedAt = Date.now();
        if (!lifecycleState.quitting) await parts.persistence.flush();
        await recordingState.audio.finishRefinement?.(session.id, nextSpeaker(session.transcript));
        parts.persistence.save();
        if (wasRunning) parts.webhooks.publish(session, 'session.ended');
      }
      finally {answersState.requesting=false;parts.presentation.update();}
      await parts.answers.updateNotesAfterSession();
      return parts.presentation.snapshot();
    },
    'start': async (payload) => {
      if (payload?.incognito === true) {
        await parts.actions.action('new-incognito');
      } else if (payload?.newChat && (!parts.sessions.isFreshChat() || parts.sessions.hasHistory(parts.sessions.active()))) {
        const profile = parts.materials.activeMaterialProfileId();
        await parts.actions.action('new', { force: true });
        if (parts.materials.materialProfileExists(profile)) parts.sessions.active().materialProfileId = profile;
        parts.persistence.save();
        parts.presentation.update();
      }
      if (parts.settings.supportsModes()) await parts.materials.refreshContext();
      const mini = payload?.mini === true;
      if (parts.panelLayout.state.mini !== mini) parts.panelLayout.setMini(mini);
      if (!mini && parts.panelLayout.state.compact) parts.panelLayout.setCompact(false);
      parts.windows.showWindow();
      if (payload?.transcriptEntry || payload?.notes) windowsState.win.webContents.send('state', parts.presentation.snapshot({ includeHistory:false }));
      if (typeof payload?.transcriptEntry === 'string') windowsState.win.webContents.send('navigate', { transcriptEntry: payload.transcriptEntry });
      else if (payload?.notes) windowsState.win.webContents.send('navigate', 'notes');
      else if (payload?.noteSessionId && payload.noteSessionId === parts.sessions.active()?.id) {
        await parts.windows.detached.detach('notepad', undefined, payload.noteIndex);
      }
      if(!providersState.connected && !providersState.connecting) void parts.providers.connect();
      return parts.presentation.snapshot();
    },
    'download-speech-model': async () => {
      void selectedSpeechModel()?.prepare().catch(() => {});
      return parts.presentation.snapshot();
    },
    'setup-browser-microphone': async () => { await setupBrowserMicrophone(true); return parts.presentation.snapshot(); },
    'export-browser-microphone': async () => {
      const browserMicrophone = recordingState.browserMicrophone;
      if (!browserMicrophone) return parts.presentation.snapshot();
      const { microphoneBrowser } = settingsState.preferences;
      const { canceled, filePaths } = await dialog.showOpenDialog(parts.windows.dialogParent(), {
        title: parts.presentation.ui('Choose where to save the browser extension'),
        buttonLabel: parts.presentation.ui('Save extension here'),
        defaultPath: app.getPath('downloads'),
        properties: ['openDirectory', 'createDirectory'],
      });
      if (!canceled && filePaths[0]) {
        try { await browserMicrophone.exportTo(filePaths[0], microphoneBrowser); }
        catch (error) { throw withNotice(error, errorNotice(error, 'Could not save the browser extension.')); }
      }
      return parts.presentation.snapshot();
    },
    'permissions': handlePermissions,
    'microphone-permission': handlePermissions,
    'finish-permissions-onboarding': async provider => {
      if (!recordingState.permissionsOnboarding || recordingState.finishingPermissions) return parts.presentation.snapshot();
      if (provider && !findProvider(provider)) throw new Error('Unknown answer provider.');
      const previous = providersState.selectedProvider;
      if (provider && !linkedChatProvider(parts.sessions.active())) parts.providers.restoreProviderSelection(provider);
      recordingState.finishingPermissions = true;
      settingsState.preferences.permissionsOnboardingComplete = true;
      if (await parts.persistence.writeState()) {
        recordingState.permissionsOnboarding = false;
        parts.lifecycle.activateServices();
      } else {
        parts.providers.restoreProviderSelection(previous);
        settingsState.preferences.permissionsOnboardingComplete = false;
      }
      recordingState.finishingPermissions = false;
      parts.presentation.update();
      return parts.presentation.snapshot();
    },
    'listen': async () => {
      if (recordingState.audioBusy || answersState.requesting) return parts.presentation.snapshot();
      if (parts.answers.hasPendingNotes()) throw new Error('Wait for the session notes before starting a new recording.');
      recordingState.audioBusy = true; presentationState.problem = ''; parts.presentation.update();
      try {
        if (recordingState.listening) {
          parts.answers.clearAutoReply();
          await recordingState.audio.stop();
        }
        else {
          if (recordingState.audioCheck) await stopAudioCheck();
          delete parts.sessions.active().endedAt;
          const { microphoneBrowser } = settingsState.preferences;
          const access = microphonePermission(microphoneBrowser);
          if (access) await access;
          recordingState.audioStatus = recordingState.audio.usesCodex() ? 'Opening a Codex dictation session…'
            : textMessage('Loading {model} locally…', { model: modelName(speechEngine()) });
          recordingState.audio.dictation?.reset();
          const speaker = nextSpeaker(parts.sessions.active().transcript);
          await recordingState.audio.start({ microphone: recordingState.microphone, microphoneBrowser,
            pid: recordingState.audioPid, sessionId: sessionsState.activeId, echo: settingsState.preferences.echoSuppression,
            diarization: !microphoneBrowser && settingsState.preferences.diarization, speaker,
            diarizationEngine: settingsState.preferences.diarizationEngine, refineSpeakers: settingsState.preferences.refineSpeakers });
          recordingState.sessionRunning=true;
          if (!lifecycleState.quitting) await parts.persistence.flush();
        }
      } catch (error) {
        const notice = audioFailure(error);
        throw withNotice(error, notice);
      } finally { recordingState.audioBusy = false; parts.presentation.update(); }
      return parts.presentation.snapshot();
    },
    'settings': async (payload) => {
      if (answersState.busy || answersState.requesting || recordingState.listening || recordingState.audioBusy) throw new Error('Stop answering and recording before editing settings.');
      if (payload.model || payload.effort) {
        await parts.actions.action('answer-model',{model:payload.model,effort:payload.effort});
      }
      if (typeof payload.microphone==='string') recordingState.microphone=payload.microphone;
      if (applicationAudio && typeof payload.audioPid==='string') recordingState.audioPid=payload.audioPid;
      parts.persistence.save();parts.presentation.update();return parts.presentation.snapshot();
    },
    'sources': async (payload) => {
      try {
        const devices = await runFile(captureBinary, [...(captureLaunch.args || []), '--devices'], {
          timeout: 15000, windowsHide: true, env: { ...process.env, ...captureLaunch.env },
        });
        const sources = JSON.parse(devices.stdout);
        if (macOS && payload?.includeBrowsers) {
          const browsers = await runFile(captureBinary, ['--microphone-browsers', ...BROWSER_MICROPHONE_APPS], { timeout: 10000 });
          sources.browsers = JSON.parse(browsers.stdout).browsers;
        }
        return sources;
      } catch (error) {
        const failure = linux && error.stderr?.trim() || error;
        const notice = errorNotice(failure, 'Could not list audio devices. Reconnect your device and try again.');
        throw withNotice(error, notice);
      }
    },
    'applications': async () => {
      if (!applicationAudio) return { applications: [] };
      try {
        const sources = await runFile(captureBinary, ['--sources'], { timeout: 30000, windowsHide: true });
        return JSON.parse(sources.stdout);
      } catch (error) {
        throw new UiError('Could not list audio applications. Try again.', undefined, { cause: error });
      }
    },
  };

  function initializeAudio() {
    for (const engine of LOCAL_ENGINES) {
      recordingState.speechModels[engine] = new SpeechModel({ cache: path.join(dataDir, 'models'), engine, onChange: parts.presentation.update });
    }
    const onnxSpeechWorker = { command: process.execPath, env: { ELECTRON_RUN_AS_NODE: '1' },
      args: [path.join(root, 'src', 'speech', 'workers', 'transcribe-onnx.cjs'), path.join(dataDir, 'models')] };
    recordingState.onnxSpeechWorker = onnxSpeechWorker;
    const mlxSpeechWorker = {
      command: python,
      env: { TOKENIZERS_PARALLELISM: 'false', NUMBA_CACHE_DIR: path.join(dataDir, 'numba-cache') },
      args: ['-EsBu', path.join(root, 'src', 'speech', 'workers', 'transcribe.py')],
    };
    if (macOS) {
      recordingState.browserMicrophone = new BrowserMicrophone({
        directory: path.join(dataDir, 'browser-microphone'), appData: appDataDir, executable: process.execPath,
        openBrowser: (id, address) => runFile('/usr/bin/open', address ? ['-b', id, address] : ['-gj', '-b', id], { timeout: 10000 }),
        revealExtension: folder => shell.showItemInFolder(folder), onChange: parts.presentation.update,
      });
      const browser = settingsState.preferences.microphoneBrowser;
      if (browser) void recordingState.browserMicrophone.prepare(browser).catch(parts.presentation.report);
    }
    const directory = path.join(dataDir, 'audio-temp');
    recordingState.audio = new AudioPipeline({ helper: captureBinary, captureLaunch, directory,
      hardwareAcceleration: settingsState.preferences.hardwareAcceleration,
      journal: new SegmentJournal(directory, sessionsState, parts.persistence),
      browserMicrophone: recordingState.browserMicrophone,
      speechHint: sessionId => {
        if (!recordingState.speechModels.whisper?.useMlx) return;
        const session = parts.sessions.sessionById(sessionId);
        return parts.materials.vocabularyFor(session)?.hint;
      },
      workerLaunch: engine => engine === 'tinyasr'
        ? { command: tinyAsrWorker, args: [], env: {} }
        : recordingState.speechModels[engine].useMlx ? mlxSpeechWorker : onnxSpeechWorker,
      prepareModel: async engine => {
        const model = recordingState.speechModels[engine];
        if (!settingsState.preferences.microphoneBrowser) return model.prepare();
        const cached = await model.cachedPath();
        if (!cached) throw new UiError('Browser recording requires a copy of GigaAM already installed on this Mac.');
        return cached;
      },
      dictation: createDictation({
        fetch: request => net.fetch(request),
        async loadAccess(refreshToken) {
          const launch = providersState.codexConnection?.launch;
          const choices = launch ? [launch] : codexLaunches(await parts.providers.selectedCodexProfile());
          return providersState.codex.dictationAccess(choices, refreshToken);
        },
      }),
      engine: speechEngine(), whisperLanguage: settingsState.preferences.whisperLanguage });
    recordingState.audioStatus = idleAudioStatus();
  }

  async function recoverPendingAudio() {
    if (uiFixture || lifecycleState.quitting || parts.persistence.state.readOnly ||
        !sessionsState.sessions.some(session => session.pendingAudio?.length)) return;
    try { await recordingState.audio.recoverPending(); }
    catch (error) {
      if (!lifecycleState.quitting) parts.presentation.report(audioFailure(error));
    }
  }

  async function discardPendingAudio(sessions) {
    await recordingState.audio?.journal?.discard(sessions).catch(error => parts.presentation.report(audioFailure(error)));
  }

  function preparePermissionOnboarding() {
    recordingState.permissionsOnboarding = !uiFixture && settingsState.preferences.permissionsOnboardingComplete !== true;
  }

  function closeRecording() {
    speechCompletion.clear();
    parts.teleprompter?.stop();
    return Promise.allSettled([
      recordingState.audio?.close(),
      stopAudioCheck(),
      recordingState.browserMicrophone?.close(),
      ...Object.values(recordingState.speechModels).map(model => model.close()),
    ]);
  }

  return {
    initializeAudio, recoverPendingAudio, discardPendingAudio, preparePermissionOnboarding, closeRecording, speechCompletion,
    pendingAudio, capturePermissions, selectedSpeechModel, bindRecordingEvents, idleAudioStatus, speechEngine, setupBrowserMicrophone,
    stopAudioCheck, actions,
  };
}

module.exports = { createRecording };
