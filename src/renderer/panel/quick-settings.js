window.createArtemioQuickSettings = function createQuickSettings({ $, act, t, updateOptions, getState }) {
  let quickSettingsRequest;
  let quickMicrophones = [];
  let quickVoiceOutputs = [];
  let voicePicker;
  const voiceSelect = $('quick-live-voice');

  async function loadVoices() {
    const picker = voicePicker = { profile: getState().connectedCodexProfile, loading: true };
    const result = await act('live-voices');
    if (voicePicker !== picker) return;
    picker.loading = false;
    if (result.ok) picker.list = result.value;
    renderLiveVoices(getState());
  }

  function renderLiveVoices(s) {
    const section = $('quick-live-settings');
    section.hidden = s.selectedProvider !== 'codex' || !s.connected || !!s.connecting;
    if (section.hidden) { voicePicker = undefined; return; }
    if (!voicePicker || voicePicker.profile !== s.connectedCodexProfile) void loadVoices();
    const { loading, list, pending, failed } = voicePicker;
    const entries = (list?.options || []).map(({ voice, name }) => [voice, name]);
    const unavailable = !entries.length;
    let selected = list?.account ? list.selected : s.preferences.liveVoice;
    if (!entries.some(([voice]) => voice === selected)) selected = '';
    if (unavailable) entries.push(['', t(loading ? 'Loading' : 'Unavailable')]);
    else if (!list.account) entries.unshift(['', t('ChatGPT default')]);
    else if (!selected) entries.unshift(['', t('Choose a voice')]);
    updateOptions(voiceSelect, entries, pending || selected);
    if (list?.account && !selected && !unavailable) voiceSelect.options[0].disabled = true;
    voiceSelect.disabled = unavailable || !!pending || !!s.live;
    $('quick-live-retry').hidden = loading || !unavailable;
    const hint = $('quick-live-hint');
    let message = '';
    if (pending) message = 'Saving voice…';
    else if (failed) message = 'Could not change the ChatGPT voice. Try again.';
    else if (s.live) message = 'End the Live call to change the voice.';
    else if (list?.account && !unavailable) message = 'This also changes the voice in ChatGPT.';
    hint.hidden = !message;
    hint.textContent = t(message);
  }

  $('quick-live-retry').onclick = () => {
    voicePicker = undefined;
    renderLiveVoices(getState());
  };
  voiceSelect.onchange = async () => {
    const picker = voicePicker;
    if (voiceSelect.disabled || !picker?.list) return;
    const voice = voiceSelect.value;
    if (!picker.list.account) return act('widget-preferences', { liveVoice: voice });
    if (!voice || voice === picker.list.selected) return;
    picker.pending = voice;
    renderLiveVoices(getState());
    const result = await act('live-set-account-voice', { id: picker.list.id, voice });
    if (voicePicker !== picker) return;
    picker.pending = undefined;
    picker.failed = !result.ok || !result.value;
    if (!picker.failed) picker.list.selected = voice;
    renderLiveVoices(getState());
  };

  function renderQuickSettings(s) {
    const p=s.preferences;
    const microphones=[['',t('System default microphone')],...quickMicrophones.map(item=>[item.id,item.name])];
    if(s.microphone && !microphones.some(([id])=>id===s.microphone)) microphones.push([s.microphone,t('Selected microphone')]);
    updateOptions($('quick-mic'),microphones,s.microphone);
    $('quick-mic').parentElement.hidden = !!p.microphoneBrowser;
    $('quick-mic').disabled=s.listening || s.audioBusy || s.busy || s.requesting;
    renderLiveVoices(s);
    $('quick-voice-settings').hidden = !!(s.windows || s.linux);
    if (!$('quick-voice-settings').hidden) {
      $('quick-voice-enabled').checked = !!p.speakAnswers;
      updateOptions($('quick-voice-output'), ArtemioAnswerVoice.voiceOutputOptions(t, quickVoiceOutputs, p.voiceOutput), p.voiceOutput || '');
    }
    const options=[['',t('Monitor with the Artёmio window')],...(s.displays||[]).map(d=>[d.id,d.label || t('Monitor {index}',d)])];
    if(p.displayId && !options.some(([id])=>id===p.displayId)) options.push([p.displayId,t('Disconnected monitor')]);
    updateOptions($('quick-display'),options,p.displayId || '');
    $('quick-display').parentElement.hidden = !!s.wayland;
    for (const [id,label,value] of [['quick-opacity','opacity-value',p.panelOpacity||100],['quick-font','font-value',p.answerFontSize||14]]) {
      if(document.activeElement!==$(id)) $(id).value=value;
      $(label).textContent=label==='opacity-value' ? `${$(id).value}%` : `${$(id).value} px`;
    }
    $('quick-auto').checked=!!p.autoReply;
    const canUseContext = s.supportsModes && s.modeId !== 'plain';
    for (const [id, key] of [['quick-system-context','systemContext'],['quick-knowledge','knowledgeSearch']]) {
      const checkbox = $(id);
      checkbox.checked = canUseContext && !!p[key];
      checkbox.disabled = !canUseContext;
      checkbox.parentElement.title = canUseContext ? '' : t('Available in chats that use an Artёmio mode.');
    }
    $('quick-multi').checked=!!p.multiScreenshot;
  }
  async function openQuickSettings() {
    if (!getState()) return;
    const request = {};
    quickSettingsRequest = request;
    const result = await act('quick-settings', 'open');
    if (quickSettingsRequest !== request) return;
    if (!result.ok) { closeQuickSettings(); return; }
    request.height = result.value;
    return showQuickSettings();
  }
  async function showQuickSettings() {
    const request = quickSettingsRequest;
    const settings = $('quick-settings');
    // The viewport can still have its previous height when the native resize replies.
    if (!request?.height || window.innerHeight < request.height || !settings.hidden) return;
    renderQuickSettings(getState());
    settings.hidden = false;
    settings.scrollTop = 0;
    $('quick-toggle').setAttribute('aria-expanded', 'true');
    $('quick-full-settings').focus({ preventScroll: true });
    const result = await act('sources');
    if (quickSettingsRequest === request && result.ok && result.value?.microphones) {
      quickMicrophones = result.value.microphones;
      quickVoiceOutputs=result.value.voiceOutputs || [];
      renderQuickSettings(getState());
    }
  }
  function closeQuickSettings(restore = true) {
    if (!quickSettingsRequest) return;
    quickSettingsRequest = undefined;
    voicePicker = undefined;
    $('quick-settings').hidden=true;
    void act('quick-settings', restore ? 'close' : 'dismiss');
    void act('preview-display', null);
    $('quick-toggle').setAttribute('aria-expanded','false');
    if(restore) $('quick-toggle').focus();
  }

  window.addEventListener('resize', showQuickSettings);
  $('quick-toggle').onclick = () => quickSettingsRequest ? closeQuickSettings() : openQuickSettings();
  $('quick-close').onclick = () => closeQuickSettings();
  for (const [button, page] of [['quick-shortcuts', 'shortcuts'], ['quick-materials', 'materials'], ['quick-full-settings']]) {
    $(button).onclick = () => {
      closeQuickSettings();
      return page ? act('open-dashboard', page) : act('open-settings');
    };
  }
  const { bindActions, bindSelections } = window.ArtemioControls;
  bindActions(act, { 'quick-quit': 'quit' });
  bindSelections(act, 'settings', { 'quick-mic': 'microphone' });
  bindSelections(act, 'widget-preferences', { 'quick-voice-output': 'voiceOutput' });
  const displaySelect = $('quick-display');
  for (const event of ['focusin', 'pointerover', 'click']) {
    displaySelect.addEventListener(event, ({ target }) => {
      if (target instanceof HTMLOptionElement) void act('preview-display', target.value);
    });
  }
  displaySelect.onchange = () => {
    const displayId = displaySelect.value;
    void act('preview-display', displayId);
    return act('widget-preferences', { displayId });
  };
  for (const [id,key] of [['quick-auto','autoReply'],['quick-voice-enabled','speakAnswers'],['quick-system-context','systemContext'],['quick-knowledge','knowledgeSearch'],['quick-multi','multiScreenshot']]) {
    $(id).onchange=()=>act('widget-preferences',{[key]:$(id).checked});
  }
  for (const [id,key,output,unit] of [['quick-opacity','panelOpacity','opacity-value','%'],['quick-font','answerFontSize','font-value',' px']]) {
    $(id).oninput=()=>{
      const value=Number($(id).value);
      $(output).textContent=`${value}${unit}`;
      if(key==='answerFontSize') document.documentElement.style.setProperty('--artemio-text-size',`${value}px`);
      else if (getState()?.linux) document.documentElement.style.opacity = String(value / 100);
      else void act('preview-panel-opacity', value);
    };
    $(id).onchange=()=>act('widget-preferences',{[key]:Number($(id).value)});
  }

  function render(snapshot, collapsing) {
    if (collapsing && !$('quick-settings').hidden) closeQuickSettings(false);
    if (snapshot.linux && document.activeElement !== $('quick-opacity')) {
      document.documentElement.style.opacity = String((snapshot.preferences.panelOpacity || 100) / 100);
    }
    if (document.activeElement !== $('quick-font')) {
      document.documentElement.style.setProperty('--artemio-text-size', `${snapshot.preferences.answerFontSize || 14}px`);
    }
    if (!$('quick-settings').hidden) renderQuickSettings(snapshot);
  }

  function cancelDisplayPreview() {
    if (!displaySelect.matches(':open')) return false;
    void act('preview-display', null);
    return true;
  }

  return { render, close: closeQuickSettings, cancelDisplayPreview };
};
