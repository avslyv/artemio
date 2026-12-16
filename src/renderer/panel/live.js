window.createArtemioLive = function createLive({ $, act, t, getState, onStart, onLevel, report }) {
  const { labelButton, setPressed } = window.ArtemioControls;
  const toggle = $('live-toggle');
  const mute = $('live-mute');
  let current;

  function dispose(call) {
    if (!call || call.disposed) return;
    call.disposed = true;
    clearTimeout(call.timeout);
    clearInterval(call.meter);
    call.stream?.getTracks().forEach(track => track.stop());
    if (call.output) {
      call.output.pause();
      call.output.srcObject = null;
    }
    call.peer?.close();
    if (call === current) current = undefined;
  }

  async function stop(call, reason) {
    if (!call || call.disposed) return;
    // Silence both directions immediately, even while Codex commits the last words.
    dispose(call);
    if (call.id) await act('live-stop', { id: call.id, reason });
  }

  function render(snapshot) {
    const { live, selectedProvider, busy, requesting, capturing, audioBusy, connected, connecting } = snapshot;
    if (current?.id && (live?.id !== current.id || live.phase === 'stopping')) dispose(current);
    toggle.hidden = !live && selectedProvider !== 'codex';
    toggle.disabled = live ? live.phase === 'stopping' : !!current || busy || requesting || capturing || audioBusy || connecting || !connected;
    toggle.dataset.phase = live?.phase || '';
    setPressed(toggle, !!live, $('live-wave'), $('live-end'));
    labelButton(toggle, t(live?.phase === 'starting' ? 'Cancel connection' : live ? 'End GPT Live' : 'Start GPT Live'));
    if (!live) toggle.title = t('Talk to GPT Live using your system microphone. OpenAI receives your voice and recent chat context.');
    mute.hidden = live?.phase !== 'connected';
    const muted = !!current?.muted;
    mute.setAttribute('aria-pressed', String(muted));
    $('live-slash').toggleAttribute('hidden', !muted);
    labelButton(mute, t(muted ? 'Unmute microphone' : 'Mute microphone'));
    if (!live) { toggle.querySelector('span').textContent = 'Live'; return; }
    const status = live.phase === 'starting' ? 'Connecting to GPT Live…' : live.phase === 'stopping' ? 'Ending GPT Live…'
      : muted ? 'GPT Live · Microphone muted' : 'GPT Live · Microphone on';
    $('audio-status').hidden = false;
    $('audio-status').textContent = t(status);
    toggle.querySelector('span').textContent = live.phase === 'starting' ? t('Cancel') : t('End Live');
  }

  async function levels(peer) {
    const stats = await peer.getStats();
    if (current?.peer !== peer) return;
    for (const row of stats.values()) {
      if (row.kind !== 'audio' || (row.type !== 'inbound-rtp' && (row.type !== 'media-source' || current.muted))) continue;
      onLevel({ value: row.audioLevel });
    }
  }

  async function connect(call) {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false,
    });
    if (call.disposed) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    call.stream = stream;
    const peer = call.peer = new RTCPeerConnection();
    const [mic] = stream.getAudioTracks();
    mic.onended = () => void stop(call, 'microphone');
    peer.addTrack(mic, stream);
    call.channel = peer.createDataChannel('oai-events');
    call.output = new Audio();
    peer.ontrack = event => {
      if (call.disposed || event.track.kind !== 'audio') return;
      call.output.srcObject = new MediaStream([event.track]);
      void call.output.play().catch(() => stop(call, 'connection'));
    };
    peer.onconnectionstatechange = () => {
      if (call.disposed) return;
      clearTimeout(call.timeout);
      if (peer.connectionState === 'connected') {
        if (call.meter) return;
        call.meter = setInterval(() => void levels(peer).catch(() => {}), 90);
        void act('live-connected', call.id).then(result => {
          if (!result.ok || !result.value) void stop(call, 'connection');
        });
      } else if (peer.connectionState === 'disconnected') {
        call.timeout = setTimeout(() => void stop(call, 'connection'), 6000);
      } else if (['closed', 'failed'].includes(peer.connectionState)) void stop(call, 'connection');
    };
    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    if (call.disposed) return;
    const result = await act('live-offer', { id: call.id, sdp: offer.sdp });
    if (call.disposed) return;
    if (!result.ok || !result.value) return stop(call);
    await peer.setRemoteDescription({ type: 'answer', sdp: result.value });
  }

  toggle.onclick = async () => {
    const state = getState();
    if (current) return stop(current);
    if (state.live) return act('live-stop', { id: state.live.id });
    const call = current = {};
    onStart();
    toggle.disabled = true;
    const result = await act('live-begin', state.session.id);
    if (!result.ok || !result.value) {
      dispose(call);
      render(getState());
      if (result.error) report(result.error);
      return;
    }
    call.id = result.value;
    if (call.disposed) return act('live-stop', { id: call.id });
    try { await connect(call); }
    catch { await stop(call, call.stream ? 'connection' : 'microphone'); }
  };
  mute.onclick = () => {
    if (!current?.stream) return;
    current.muted = !current.muted;
    current.stream.getAudioTracks().forEach(track => { track.enabled = !current.muted; });
    render(getState());
  };
  window.addEventListener('pagehide', () => void stop(current));
  document.addEventListener('visibilitychange', () => { if (document.hidden) void stop(current); });

  function release(id) {
    if (current?.id === id) dispose(current);
  }
  return { render, release };
};
