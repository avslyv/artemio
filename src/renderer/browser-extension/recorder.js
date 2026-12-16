const chrome = globalThis.chrome;
let recording;

function send(id, type, data) {
  return chrome.runtime.sendMessage({ target: 'worker', type, id, data });
}

function stop(id) {
  if (recording?.id !== id) return;
  const { stream, context } = recording;
  recording = undefined;
  stream?.getTracks().forEach(track => track.stop());
  if (context) void context.close();
}

async function start(id) {
  if (recording) stop(recording.id);
  const current = recording = { id };
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true } });
    if (recording !== current) { stream.getTracks().forEach(track => track.stop()); return; }
    current.stream = stream;
    const context = current.context = new AudioContext({ sampleRate: 16000 });
    if (context.sampleRate !== 16000) throw new Error('Unsupported microphone sample rate');
    await context.audioWorklet.addModule('pcm-worklet.js');
    if (recording !== current) return;
    const source = context.createMediaStreamSource(stream);
    const worklet = new AudioWorkletNode(context, 'artemio-pcm');
    worklet.port.onmessage = ({ data }) => {
      if (recording !== current) return;
      const pcm = btoa(String.fromCharCode(...new Uint8Array(data)));
      void send(id, 'pcm', pcm).then(active => { if (!active) stop(id); }, () => stop(id));
    };
    const [track] = stream.getAudioTracks();
    track.onended = () => { if (recording === current) { void send(id, 'error'); stop(id); } };
    await context.resume();
    if (recording !== current) return;
    if (!await send(id, 'started')) { stop(id); return; }
    if (recording === current) source.connect(worklet).connect(context.destination);
  } catch {
    if (recording === current) { stop(id); void send(id, 'error'); }
  }
}

chrome.runtime.onMessage.addListener(message => {
  if (message.target !== 'recorder') return;
  if (message.type === 'start') void start(message.id);
  else if (message.type === 'stop') stop(message.id);
});
