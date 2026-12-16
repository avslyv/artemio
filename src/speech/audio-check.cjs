const { spawn } = require('node:child_process');
const { readJsonLines } = require('../shared/json-lines.cjs');

const SIGNAL_THRESHOLD = 0.032;

function checkChannel({ helper, captureLaunch, microphone, pid, signal, onUpdate, startupTimeout }, source, onStarted) {
  if (signal.aborted) return;
  const { args: prefix = [], env } = captureLaunch;
  const child = spawn(helper, [...prefix, '--meter', source, '--microphone', microphone, '--pid', String(pid)], {
    stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, env: { ...process.env, ...env },
  });
  child.stdin.on('error', () => {});

  return new Promise(resolve => {
    let ready = false, stopping = false, failure, killTimer, idleTimer;
    const startupTimer = setTimeout(() => stop('The audio check timed out while opening this channel.'), startupTimeout);
    const publish = level => onUpdate({ source, phase: 'checking', level, heard: level > SIGNAL_THRESHOLD });
    const abort = () => stop();
    signal.addEventListener('abort', abort, { once: true });

    function stop(error) {
      if (stopping) return;
      stopping = true;
      failure = error;
      clearTimeout(startupTimer);
      clearTimeout(idleTimer);
      child.stdin.end('stop\n');
      killTimer = setTimeout(() => child.kill('SIGKILL'), 2500);
    }

    child.on('error', stop);
    child.once('close', () => {
      clearTimeout(startupTimer);
      clearTimeout(idleTimer);
      clearTimeout(killTimer);
      signal.removeEventListener('abort', abort);
      if (!signal.aborted) {
        const error = failure || 'Audio capture stopped unexpectedly.';
        onUpdate({ source, phase: 'unavailable', level: 0, heard: false, error });
      }
      resolve();
    });
    readJsonLines(child.stdout, frame => {
      if (stopping) return;
      switch (frame.type) {
        case 'started':
          if (ready) return;
          clearTimeout(startupTimer);
          ready = true;
          publish(0);
          onStarted?.();
          break;
        case 'error':
          stop(frame.message);
          break;
        case 'level': {
          if (!ready || frame.source !== source || !Number.isFinite(frame.value)) return;
          const level = Math.max(0, Math.min(1, frame.value));
          clearTimeout(idleTimer);
          if (level > 0) idleTimer = setTimeout(() => publish(0), 650);
          publish(level);
          break;
        }
      }
    });
  });
}

async function checkAudio({ captureLaunch = {}, startupTimeout = 15000, microphoneProblem, platform = process.platform, ...input }) {
  const options = { ...input, captureLaunch, startupTimeout };
  if (microphoneProblem) input.onUpdate({ source: 'Me', phase: 'unavailable', level: 0, heard: false, error: microphoneProblem });
  const started = platform === 'darwin' ? Promise.withResolvers() : null;
  const mic = microphoneProblem ? undefined : checkChannel(options, 'Me', started?.resolve);
  // A Core Audio tap in another process can stall AVCaptureSession.startRunning().
  // Start the tap once the microphone is ready or its helper has exited.
  if (mic && started) await Promise.race([started.promise, mic]);
  await Promise.all([mic, checkChannel(options, 'Computer')]);
}

module.exports = { checkAudio };
