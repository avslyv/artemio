const { hasMessage, isTextMessage, textMessage, translator } = require('./i18n.js');

const english = translator('en');

class UiError extends Error {
  constructor(key, values, options) {
    super(english(key, values), options);
    this.notice = textMessage(key, values);
  }
}

// Keep the exception useful to callers and diagnostics while supplying safe UI copy.
function withNotice(error, notice) {
  return Object.assign(new Error(error?.message || String(error), { cause: error }), { notice });
}

const diskFull = 'There is not enough free disk space. Free up some space and try again.';
const systemErrors = {
  ENOSPC: diskFull,
  EDQUOT: 'The storage quota was reached. Free up space or increase the quota, then try again.',
  EACCES: 'Access was denied. Check your permissions and try again.',
  EPERM: 'Access was denied. Check your permissions and try again.',
  EROFS: 'The drive is read-only. Choose a writable location and try again.',
  ENOENT: 'The file or folder could not be found.',
  ENOTDIR: 'The folder could not be found.',
  EISDIR: 'Choose a file instead of a folder.',
  EBUSY: 'The file or device is in use. Close it and try again.',
  EMFILE: 'Too many files are open. Close some and try again.',
  ENFILE: 'Too many files are open. Close some and try again.',
  EIO: 'There was a problem reading or writing data. Check the drive and try again.',
  ECONNREFUSED: 'The connection was refused. Check that the service is running.',
  ECONNRESET: 'The connection was interrupted. Try again.',
  EPIPE: 'The connection was interrupted. Try again.',
  ENOTFOUND: 'The server address could not be found. Check the address and try again.',
  EAI_AGAIN: 'The server address could not be found. Check the address and try again.',
  ENETUNREACH: 'The network is unavailable. Check your connection and try again.',
  ETIMEDOUT: 'The operation timed out. Try again.',
  ABORT_ERR: 'The operation was cancelled.',
};

const legacyAnswerErrors = {
  'Codex could not complete this answer.': textMessage('{provider} could not complete this answer.', { provider: 'Codex' }),
  'Claude could not complete this answer.': textMessage('{provider} could not complete this answer.', { provider: 'Claude Code' }),
};

function errorNotice(error, fallback = 'Something went wrong. Try again.') {
  if (isTextMessage(error) || Array.isArray(error)) return error;
  if (isTextMessage(error?.notice)) return error.notice;
  const message = (typeof error === 'string' ? error : error?.message)?.trim?.() || '';
  if (hasMessage(message)) return textMessage(message);
  if (Object.hasOwn(legacyAnswerErrors, message)) return legacyAnswerErrors[message];
  if (/^Audio capture stopped unexpectedly \([^)]+\)\./.test(message)) {
    return textMessage('Audio capture stopped unexpectedly. Check the microphone connection and retry Listen.');
  }
  if (/^Movement shortcut for (?:Up|Down|Left|Right) is unavailable\./.test(message)) {
    return textMessage('Movement shortcut is unavailable. Choose another combination.');
  }

  const code = error?.code ?? /^([A-Z][A-Z_\d]+):/.exec(message)?.[1];
  if (Object.hasOwn(systemErrors, code)) return textMessage(systemErrors[code]);
  // Older history and some helpers only provide text, rather than an OS error code.
  if (/^(?:Could not save history: )?(?:ENOSPC:|Disk full\b|\[Errno 28\]|No space left on device\b|There is not enough space on the disk\b)/i.test(message)) {
    return textMessage(diskFull);
  }
  const http = /^HTTP ([1-5]\d\d)$/.exec(message);
  if (http) return textMessage('The server returned HTTP {code}.', { code: http[1] });

  if (error?.cause instanceof Error && error.cause !== error) return errorNotice(error.cause, fallback);
  return isTextMessage(fallback) ? fallback : textMessage(fallback);
}

function audioErrorNotice(error, macOS, fallback = 'Could not record or transcribe audio. Check your audio settings and try again.') {
  const message = typeof error === 'string' ? error : error?.message;
  if (macOS && /\bTCC\b|declined.*capture/i.test(message || '')) {
    return textMessage('Enable Artёmio in System Settings → Privacy & Security → Screen & System Audio Recording, then reopen the app.');
  }
  return errorNotice(error, fallback);
}

module.exports = { UiError, withNotice, errorNotice, audioErrorNotice };
