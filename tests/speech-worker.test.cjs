const { spawnSync } = require('node:child_process');
const { test } = require('node:test');
const { strict: assert } = require('node:assert');
const { join } = require('node:path');

// Exercise the worker protocol without downloading models or requiring Apple hardware.
const stub = `
import runpy, sys, types
core = types.ModuleType("mlx.core")
core.clear_cache = lambda: print("cleared", file=sys.stderr)
sys.modules["mlx"] = types.ModuleType("mlx")
sys.modules["mlx.core"] = core
sys.modules["speech_wav"] = types.SimpleNamespace(read_speech_wav=lambda path: path)
def load(model, language=""):
    print("loading", model, language)
    if model == "missing":
        raise RuntimeError("no weights")
    def decode(path, initial_prompt=None):
        print("decoding", path, initial_prompt)
        return "  " + path + "  "
    return decode
sys.modules["mlx_recognizers"] = types.SimpleNamespace(load_parakeet=load, load_whisper=load)
runpy.run_path("transcribe.py", run_name="__main__")
`;

function run(t, engine, model = '') {
  const [cmd, ...args] = process.platform === 'win32' ? ['py.exe', '-3'] : ['python3'];
  const result = spawnSync(cmd, [...args, '-B', '-c', stub], {
    cwd: join(__dirname, '../src/speech/workers'), encoding: 'utf8',
    env: { ...process.env, PYTHONIOENCODING: 'utf-8', ARTEMIO_SPEECH_ENGINE: engine,
      ARTEMIO_SPEECH_MODEL_PATH: model, ARTEMIO_PARAKEET_MODEL_PATH: 'legacy', ARTEMIO_WHISPER_LANGUAGE: 'ru' },
    input: [false, { id: 8 }, { id: 0, path: 'привет', hint:'PostgreSQL' }, { path: 'ok', id: 2, source: 'Me' }].map(value => JSON.stringify(value)).join('\n'),
  });
  if (result.error?.code === 'ENOENT') return t.skip('Python 3 is unavailable');
  assert.equal(result.status, model === 'missing' ? 1 : 0, result.stderr);
  return { messages: result.stdout.trim().split('\n').map(line => JSON.parse(line)), log: result.stderr };
}

for (const name of ['Parakeet', 'Whisper']) {
  test(name + ' worker keeps serving after invalid input and separates model logs from JSON', t => {
    const result = run(t, name.toLowerCase());
    if (!result) return;
    const { messages, log } = result;
    assert.equal(messages.length, 6);
    assert.equal(log.includes('decoding привет PostgreSQL'), name === 'Whisper');
    assert.ok(log.includes('decoding ok None'));
    assert.deepEqual(messages[0], { type: 'status', message: 'Loading ' + name + ' locally…' });
    const model = name === 'Parakeet' ? 'mlx-community/parakeet-tdt-0.6b-v3' : 'mlx-community/whisper-large-v3-turbo';
    assert.deepEqual(messages[1], { type: 'ready', model });
    assert.ok(log.includes(name === 'Parakeet' ? 'loading legacy' : 'loading ' + model + ' ru'));
    assert.equal(log.match(/cleared/g)?.length, 2);
    assert.deepEqual(messages[2], { type: 'error', id: null, message: 'Expected a JSON transcription request' });
    assert.deepEqual(messages[3], { type: 'error', id: 8, message: "'path'" });
    for (const [index, id, source, text] of [[4, 0, 'Computer', 'привет'], [5, 2, 'Me', 'ok']]) {
      const { seconds, ...body } = messages[index];
      assert.deepEqual(body, { type: 'transcript', id, source, text });
      assert.ok(Number.isFinite(seconds) && seconds >= 0);
    }
  });
}

test('speech worker reports model startup failure and exits without readiness', t => {
  const result = run(t, 'parakeet', 'missing');
  if (!result) return;
  assert.equal(result.messages.length, 2);
  assert.deepEqual(result.messages[1], { type: 'fatal', message: 'no weights' });
});
