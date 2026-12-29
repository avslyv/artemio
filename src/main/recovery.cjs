const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

function createRecovery({ dataDir, uiFixture }, parts) {
  const marker = path.join(dataDir, 'running-session');
  const recording = parts.recording.state;
  const persistence = parts.persistence.state;
  let key, armed, pending, clock, finished = false;

  // Audio requires agreement between this installation and the committed chat.
  // Change the marker before queuing a pause, even if the database is busy.
  function arm(mode) {
    if (armed === mode) return;
    if (armed !== undefined) fs.rmSync(marker, { force: true });
    armed = undefined;
    fs.writeFileSync(marker, key + ':' + mode, { flag: 'wx', mode: 0o600 });
    armed = mode;
  }

  // Choose the startup chat before windows are ready. A clean exit removes
  // the marker even if the last database write failed.
  function hasPendingRecovery() {
    return !!persistence.previousRun && fs.existsSync(marker);
  }

  function startRecovery() {
    if (uiFixture || finished || key || persistence.readOnly) return false;
    const previous = persistence.previousRun;
    persistence.previousRun = undefined;
    try {
      const info = fs.lstatSync(marker, { throwIfNoEntry: false });
      if (info) {
        if (!info.isFile() || info.size > 128) throw new Error('Invalid recovery marker.');
        const match = /^([a-f0-9-]{36}):(idle|listen|muted|live)$/.exec(fs.readFileSync(marker, 'utf8'));
        if (match && previous?.key === match[1]) {
          key = match[1];
          armed = match[2];
        } else fs.unlinkSync(marker);
      }
      if (!key) {
        key = randomUUID();
        arm('idle');
        return false;
      }
    } catch (error) {
      key = undefined;
      parts.presentation.report(error, 'Could not write changes to disk. Try again.');
      return false;
    }
    const session = parts.sessions.active();
    if (!session || session.incognito || previous.sessionId !== session.id || recording.permissionsOnboarding) return false;
    if (previous.running === true) recording.sessionRunning = true;
    if (Number.isSafeInteger(previous.elapsed) && previous.elapsed > 0) {
      session.listenedMs = (session.listenedMs || 0) + previous.elapsed;
    }
    if (previous.mode === armed) {
      if (armed === 'listen' && recording.sessionRunning) pending = { session, mode: armed };
      if (armed === 'live' || armed === 'muted') pending = { session, mode: armed, home: previous.home };
    }
    try { return parts.windows.restoreWorkspace(previous.workspace); }
    catch { return false; } // Fall back to the normal window if a display went away.
  }

  function connectedCall() {
    const live = parts.live.liveStatus();
    if (live?.phase !== 'connected') return;
    return { session: parts.sessions.active(), mode: live.muted ? 'muted' : 'live', home: parts.providers.connectedProfileHome() };
  }

  function captureRecovery() {
    if (finished || uiFixture) return;
    if (!key) return persistence.previousRun;
    const session = parts.sessions.active();
    const listening = !session?.incognito && recording.listening && !recording.stoppingRecording;
    const request = connectedCall() ?? pending;
    let mode = listening ? 'listen' : 'idle';
    if (session && !session.incognito && request?.session === session) mode = request.mode;
    try { arm(mode); }
    catch (error) {
      // A marker failure must never prevent chat and transcript writes.
      clearInterval(clock);
      key = undefined;
      parts.presentation.report(error, 'Could not write changes to disk. Try again.');
      return;
    }
    if (listening && !clock) {
      // Keep time spent listening even when a long conversation goes silent.
      clock = setInterval(parts.persistence.save, 5000);
      clock.unref();
    } else if (!listening && clock) {
      clearInterval(clock);
      clock = undefined;
    }
    if (!session || session.incognito) return;
    let workspace;
    try { workspace = parts.windows.recoverySnapshot(); }
    catch { /* A window can disappear mid-save. Persist the conversation anyway. */ }
    return {
      version: 1, key, sessionId: session.id, mode, home: request?.home,
      running: recording.sessionRunning || listening,
      elapsed: recording.captureStartedAt ? Math.max(0, Date.now() - recording.captureStartedAt) : 0,
      workspace,
    };
  }

  function cancelResume() {
    if (!pending) return;
    pending = undefined;
    if (!finished) void parts.persistence.flush();
  }

  function cancelLiveResume() {
    if (pending?.mode !== 'listen') cancelResume();
  }

  async function resumeMedia(connection) {
    const request = pending;
    if (!request) return;
    try {
      if (request.mode !== 'listen') await connection;
      if (pending !== request || finished || parts.lifecycle.state.quitting || recording.permissionsOnboarding ||
          recording.listening || recording.audioBusy || parts.live.liveStatus() ||
          request.session !== parts.sessions.active()) return;
      if (request.mode === 'listen') {
        await parts.actions.action('listen');
        return;
      }
      const { win } = parts.windows.state;
      const provider = parts.providers.state;
      if (!win || win.isDestroyed() || !win.isVisible() || win.isMinimized?.() ||
          provider.selectedProvider !== 'codex' || !provider.connected || provider.connecting ||
          parts.providers.connectedProfileHome() !== request.home) return;
      // Only the visible panel can acquire a fresh microphone stream.
      win.webContents.send('state', parts.presentation.snapshot({ includeHistory: false }));
      win.webContents.send('command', { resumeLive: { sessionId: request.session.id, muted: request.mode === 'muted' } });
    } finally {
      if (pending === request) cancelResume();
    }
  }

  function rendererGone() {
    const request = connectedCall();
    if (!request || finished) return;
    pending = request;
    request.closing = parts.live.endLive();
  }

  function rendererReady() {
    if (pending?.closing) return resumeMedia(pending.closing).catch(parts.presentation.report);
  }

  function finishRecovery() {
    finished = true;
    clearInterval(clock);
    pending = undefined;
    if (!key) return;
    // Even if the final write fails, a deliberate exit disarms recovery.
    key = undefined;
    try { fs.rmSync(marker, { force: true }); }
    catch (error) { parts.presentation.report(error, 'Could not write changes to disk. Try again.'); }
  }

  return { hasPendingRecovery, startRecovery, captureRecovery, finishRecovery, resumeMedia, cancelResume, cancelLiveResume, rendererGone, rendererReady };
}

module.exports = { createRecovery };
