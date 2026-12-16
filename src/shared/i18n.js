(function () {
  const locales = typeof module === 'object' && module.exports ? require('./locales.js') : globalThis.ArtemioLocales;
  const defaultLocale = 'en';
  const defaultMessages = locales[defaultLocale].messages;
  const hasLocale = locale => typeof locale === 'string' && Object.hasOwn(locales, locale);
  const interfaceLocales = Object.entries(locales).map(([id, { name }]) => ({ id, name }));

  function matchLocale(value) {
    if (typeof value !== 'string' || !value) return;
    let locale;
    try { locale = new Intl.Locale(value.replaceAll('_', '-')); }
    catch { return; }
    const { language, baseName } = locale;
    const script = locale.script || locale.maximize().script;
    return [baseName, script && `${language}-${script}`, language].find(hasLocale);
  }

  const localeCache = new Map();
  function resolveLocale(...values) {
    for (const value of values) {
      if (hasLocale(value)) return value;
      if (typeof value !== 'string') continue;
      if (!localeCache.has(value)) localeCache.set(value, matchLocale(value));
      const match = localeCache.get(value);
      if (match) return match;
    }
    return defaultLocale;
  }
  const localeResponseLanguage = locale => locales[resolveLocale(locale)].responseLanguage;
  const messageKeys = new Set(Object.values(locales).flatMap(({ messages }) => Object.keys(messages)));
  const hasMessage = key => messageKeys.has(key);

  function interpolate(message, values, formatValue) {
    return message.replace(/\{(\w+)\}/g, (original, name) =>
      Object.hasOwn(values, name) ? formatValue(values[name]) : original);
  }

  function translator(locale) {
    const id = resolveLocale(locale);
    const { messages } = locales[id];
    let numbers;
    const translate = (key, values = {}) => {
      if (typeof key !== 'string') return key;
      const source = Object.hasOwn(defaultMessages, key) ? defaultMessages[key] : key;
      const message = Object.hasOwn(messages, key) ? messages[key] : source;
      return interpolate(message, values, value => {
        if (typeof value === 'number') return (numbers ??= new Intl.NumberFormat(id)).format(value);
        return isTextMessage(value) ? renderMessage(translate, value) : value;
      });
    };
    return translate;
  }

  const textMessage = (key, values) => values ? { key, values } : { key };
  const isTextMessage = value => value !== null && typeof value === 'object' && typeof value.key === 'string';

  function renderMessage(translate, value) {
    if (Array.isArray(value)) return value.map(item => renderMessage(translate, item)).join('\n');
    return isTextMessage(value) ? translate(value.key, value.values) : translate(value || '');
  }

  const original = new WeakMap();
  function localizeDocument(document, locale) {
    const id = resolveLocale(locale);
    document.documentElement.lang = id;
    document.documentElement.dir = locales[id].direction;
    const translate = translator(id);
    for (const element of document.querySelectorAll('[data-i18n], [data-i18n-attrs]')) {
      let entry = original.get(element);
      if (!entry) {
        const attrs = (element.getAttribute('data-i18n-attrs') || '').split(',').map(name => name.trim()).filter(Boolean);
        entry = {
          text: element.hasAttribute('data-i18n') ? element.textContent.trim() : null,
          attrs: attrs.map(name => [name, element.getAttribute(name)]),
        };
        original.set(element, entry);
      }
      if (entry.locale === id) continue;
      if (entry.text !== null) element.textContent = translate(entry.text);
      for (const [name, value] of entry.attrs) {
        if (value !== null) element.setAttribute(name, translate(value));
      }
      entry.locale = id;
    }
  }

  const pluralRules = new Map();
  function count(locale, n, noun) {
    const id = resolveLocale(locale);
    const value = Number(n) || 0;
    const catalog = locales[id].counts[noun] ? id : defaultLocale;
    const forms = locales[catalog].counts[noun];
    if (!pluralRules.has(catalog)) pluralRules.set(catalog, new Intl.PluralRules(catalog));
    const form = pluralRules.get(catalog).select(value);
    const message = forms[form] ?? forms.other;
    return interpolate(message, { count: value.toLocaleString(id) }, String);
  }

  function modeName(translate, mode) {
    if (!mode?.name) return translate('General');
    return mode.name === mode.defaultName ? translate(mode.name) : mode.name;
  }

  function sessionTitle(translate, session) {
    if (session.titleKey) return translate(session.titleKey);
    if (session.titleFromTranscript && session.messages?.[0]?.transcriptLabel) {
      return chatMessageText(translate, session.messages[0]).slice(0, 65);
    }
    return session.title === 'New conversation' && !session.messages?.length && !session.codexTarget && !session.claudeTarget && !session.antigravityTarget
      ? translate(session.title) : session.title;
  }

  function audioLabel(translate, text, errorLabel = translate) {
    if (isTextMessage(text)) return renderMessage(translate, text);
    const error = text.match(/^Codex dictation failed \((.+)\) · using local Parakeet$/);
    if (error) return translate('Codex dictation failed. Switching to local Parakeet. {error}', { error: errorLabel(error[1]) });
    const device = text.match(/^Selected microphone disconnected; using (.+)\.$/);
    if (device) return translate('Selected microphone disconnected; using {device}.', { device: device[1] });
    return translate(text);
  }

  function transcriptSpeaker(line, translate, includeSource = false) {
    const source = translate(line.source);
    if (line.source !== 'Computer' || !Number.isInteger(line.speaker) || line.speaker <= 0) return source;
    const speaker = translate('Speaker {number}', { number: line.speaker });
    return includeSource ? translate('{speaker} ({source})', { speaker, source }) : speaker;
  }

  function transcriptLine(translate, line, includeSource = false) {
    return translate('{speaker}: {text}', { speaker: transcriptSpeaker(line, translate, includeSource), text: line.text });
  }

  function chatMessageText(translate, message) {
    if (message.labelKey) return translate(message.labelKey);
    if (!message.transcriptLabel) return message.text;
    const { offset, length, lines } = message.transcriptLabel;
    return message.text.slice(0, offset) + lines.map(line => transcriptLine(translate, line, true)).join('\n')
      + message.text.slice(offset + length);
  }

  function reasoningEffortLabel(translate, { reasoningEffort, label }) {
    const effort = translate(reasoningEffort);
    return label && (hasMessage(label) || effort === reasoningEffort) ? translate(label) : effort;
  }

  function renderModelDownload(notice, model, locale) {
    notice.hidden = !model;
    if (!model) return;
    const t = translator(locale);
    const downloading = model.phase === 'downloading';
    const title = notice.querySelector('strong');
    const caption = t(downloading ? 'Downloading {model}…' : 'Could not download {model}', { model: model.model || 'Parakeet' });
    if (title.textContent !== caption) title.textContent = caption;
    const progress = notice.querySelector('progress');
    const size = notice.querySelector('.model-download-size');
    progress.hidden = size.hidden = notice.querySelector('.model-download-info').hidden = !downloading;
    notice.querySelector('button').hidden = downloading;
    const failure = notice.querySelector('.model-download-error');
    failure.hidden = downloading || !model.error;
    failure.textContent = failure.hidden ? '' : renderMessage(t, model.error);
    if (downloading) {
      const percent = Math.floor(100 * model.downloaded / model.total);
      const format = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
      const formatMB = bytes => format.format(bytes / 1000000);
      progress.value = percent;
      size.textContent = t('{percent}% · {downloaded} of {total} MB', {
        percent, downloaded: formatMB(model.downloaded), total: formatMB(model.total),
      });
    }
  }

  function formatShortcut(shortcut, { windows, linux } = {}) {
    const meta = windows ? 'Win' : linux ? 'Super' : 'Cmd';
    const alt = windows || linux ? 'Alt' : 'Option';
    const primary = windows || linux ? 'Ctrl' : 'Cmd';
    const labels = new Map([
      ['commandorcontrol', primary], ['cmdorctrl', primary],
      ['command', meta], ['cmd', meta], ['super', meta], ['meta', meta],
      ['control', 'Ctrl'], ['ctrl', 'Ctrl'], ['alt', alt], ['option', alt], ['return', 'Enter'],
    ]);
    return (shortcut || '').split('+').map(part => labels.get(part.toLowerCase()) ?? part).join('+');
  }

  const api = {
    interfaceLocales, hasLocale, hasMessage, resolveLocale, localeResponseLanguage, translator, localizeDocument,
    textMessage, isTextMessage, renderMessage, count, modeName, sessionTitle, audioLabel, transcriptSpeaker,
    transcriptLine, chatMessageText, reasoningEffortLabel,
    renderModelDownload, formatShortcut,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.ArtemioI18n = api;
})();
