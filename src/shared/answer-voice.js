(function () {
  function answerSpeechText(message) {
    if (message?.role !== 'assistant' || ![undefined, 'completed'].includes(message.state) || typeof message.text !== 'string') return '';
    return message.text
      .replace(/^ {0,3}(?:`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}(?:`{3,}|~{3,})[^\n]*$/gm, '')
      .replace(/!?\[([^\]]+)\]\([^\n)]*\)/g, '$1')
      .replace(/^\s*(?:#{1,6}|[-*+]|\d+\.)[ \t]+/gm, '')
      .replace(/[*_`]/g, '').trim();
  }

  function voiceOutputOptions(translate, devices, selected) {
    const options = [['', translate('Default output device')], ...devices.map(device => [device.id, device.name])];
    if (selected && !options.some(([id]) => id === selected)) {
      options.push([selected, translate('Selected audio output unavailable')]);
    }
    return options;
  }

  const voice = { answerSpeechText, voiceOutputOptions };
  if (typeof module === 'object' && module.exports) module.exports = voice;
  else globalThis.ArtemioAnswerVoice = voice;
})();
