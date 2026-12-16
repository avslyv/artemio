const { spawn } = require('node:child_process');
const { readJsonLines } = require('../shared/json-lines.cjs');
const { UiError } = require('../shared/errors.cjs');

// Each process owns its startup deadline, diagnostic tail and line reader.
// Queue entries and the idle policy belong to the transcription session.
function launchRecognizer(launch, { engine, language, modelPath, label }, handlers) {
  const { command, args, env } = launch;
  const environment = { ...process.env, ...env };
  environment.ARTEMIO_SPEECH_ENGINE = engine;
  environment.ARTEMIO_WHISPER_LANGUAGE = language;
  if (modelPath) environment.ARTEMIO_SPEECH_MODEL_PATH = modelPath;
  const processHandle = spawn(command, args, { env: environment, windowsHide: true, stdio: 'pipe' });
  const startup = Promise.withResolvers();
  let diagnostics = '';
  let running = false;

  function rejectStartup(error) {
    clearTimeout(deadline);
    startup.reject(error);
  }
  const deadline = setTimeout(() => {
    rejectStartup(new UiError('{model} setup timed out. Check your connection and retry.', label));
    processHandle.kill();
  }, 10 * 60 * 1000);

  const reader = readJsonLines(processHandle.stdout, frame => {
    if (frame.type === 'ready') {
      running = true;
      clearTimeout(deadline);
      startup.resolve(frame);
    } else if (frame.type === 'fatal') {
      rejectStartup(new Error(frame.message));
      processHandle.kill();
    }
    handlers.receive(frame);
  });
  processHandle.on('error', rejectStartup);
  processHandle.stdin.on('error', () => {}); // The exit path settles outstanding requests.
  processHandle.stderr.on('data', data => {
    diagnostics = (diagnostics + data).slice(-1500);
  });
  processHandle.once('close', () => {
    reader.close();
    if (!running) {
      const cause = diagnostics ? new Error(diagnostics) : undefined;
      rejectStartup(new UiError('Could not start {model}. Restart Artёmio and try again.', label, { cause }));
    }
    handlers.closed();
  });
  return { child: processHandle, ready: startup.promise };
}

module.exports = { launchRecognizer };
