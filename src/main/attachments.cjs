const { desktopCapturer, screen, dialog, nativeImage } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const { searchFiles } = require('./file-search.cjs');
const { MAX_FILE_BYTES, IMAGE_EXTENSIONS, DOCUMENT_EXTENSIONS, extensionOf, ocrImage, decodePlainText } = require('../knowledge/file-formats.cjs');
const { textMessage } = require('../shared/i18n.js');
const { UiError, withNotice, errorNotice, audioErrorNotice } = require('../shared/errors.cjs');
const { QUICK_REPLY_PROMPTS } = require('../conversation/answer-actions.cjs');
const { ATTACHED_TEXT_LIMIT, sessionFiles } = require('../conversation/session-request.cjs');

function createAttachments(environment, parts) {
  const { captureBinary, dataDir, launchFolder, linux, macOS, python, root, runFile, wayland, windows } = environment;
  const answersState = parts.answers.state;
  const attachmentsState = parts.attachments.state;
  const lifecycleState = parts.lifecycle.state;
  const sessionsState = parts.sessions.state;
  const settingsState = parts.settings.state;
  const windowsState = parts.windows.state;

  Object.assign(attachmentsState, {
    capturing: false,
    readingAttachments: false,
    restorePanelAfterCapture: false,
    fileMentionSearch: undefined,
    quickReplyAttachments: QUICK_REPLY_PROMPTS.map(()=>[]),
    editingQuickReplyAttachments: false,
  });

  const MAX_IMAGE_SIZE = 1920;

  // Live reserves the answer slot for the entire call. Its draft is editable
  // once connected, except while a capture, import or upload owns the queue.
  function attachmentLocked() {
    return attachmentsState.capturing || (answersState.requesting && parts.live.liveStatus()?.phase !== 'connected');
  }

  function screenshotDisplay(displayId) {
    return displayId ? screen.getAllDisplays().find(display => String(display.id) === displayId)
      : screen.getDisplayMatching(windowsState.win.getBounds());
  }

  function thumbnailSize({ width, height }) {
    const longest = Math.max(width, height);
    const scale = longest > MAX_IMAGE_SIZE ? MAX_IMAGE_SIZE / longest : 1;
    return { width: Math.round(width * scale), height: Math.round(height * scale) };
  }

  async function displaySource(display, explicit) {
    const options = { types: ['screen'], thumbnailSize: thumbnailSize(display.size) };
    const available = await desktopCapturer.getSources(options);
    const target = String(display.id);
    // Some compositors omit display ids. Never substitute another monitor for a user selection.
    return available.find(item => item.display_id === target) || (explicit ? undefined : available[0]);
  }

  async function captureScreen(forRequest = false) {
    if (parts.recording.capturePermissions.isChecking('screen')) throw new Error('Wait for the screen access check to finish.');
    if (forRequest ? attachmentsState.capturing : attachmentLocked()) throw new Error('Wait until screen capture or sending finishes.');
    attachmentsState.capturing=true;parts.presentation.update();
    const liveCapture = parts.live.liveStatus()?.phase === 'connected';
    let transparentStyle;
    let focused=false;
    try {
      focused=windowsState.win.isFocused();
      const displayId = wayland ? '' : settingsState.preferences.displayId;
      parts.windows.displayHighlight.hide();
      const display = screenshotDisplay(displayId);
      if (!display) throw new Error('The selected monitor is disconnected. Choose another monitor.');
      // Hiding the panel ends the microphone session. Make it transparent
      // during this capture while preserving real hide/minimize events.
      if (liveCapture) {
        if (linux) transparentStyle = await windowsState.win.webContents.insertCSS('html { opacity: 0 !important }');
        else windowsState.win.setOpacity(0);
      } else {
        attachmentsState.restorePanelAfterCapture = windowsState.win.isVisible();
        windowsState.win.hide();
      }
      await new Promise(r => setTimeout(r, 180));
      const source = await displaySource(display, Boolean(displayId));
      if (!source || source.thumbnail.isEmpty()) throw new Error(macOS
        ? 'Enable Artёmio under System Settings → Privacy & Security → Screen & System Audio Recording, then reopen the app.'
        : linux ? 'Could not capture this display. Check your Linux screen-sharing settings or select another display.'
          : 'Could not capture this display. Unlock your Windows session or select another monitor.');
      await setAttachment(source.thumbnail.toPNG(), 'Screen', 'screen');
    } catch (error) {
      const notice = audioErrorNotice(error, macOS, 'Could not capture the screen. Check screen access and try again.');
      throw withNotice(error, notice);
    } finally {
      attachmentsState.capturing=false;
      if (transparentStyle && !windowsState.win.isDestroyed()) await windowsState.win.webContents.removeInsertedCSS(transparentStyle);
      if (liveCapture && !linux) parts.windows.applyAppearance();
      const showPanel = attachmentsState.restorePanelAfterCapture;
      attachmentsState.restorePanelAfterCapture = false;
      parts.presentation.update();
      if (showPanel) parts.windows.showWindow({focus:focused});
    }
  }

  function scaleAttachment(image, limit) {
    if (image.isEmpty()) throw new Error('Select an image in PNG or JPEG format.');
    if (!limit) return image;
    const { width, height } = image.getSize();
    const axis = width >= height ? 'width' : 'height';
    return Math.max(width, height) > limit ? image.resize({ [axis]: limit }) : image;
  }

  const imageDirectory = path.join(dataDir, 'images');

  async function storeImage(image) {
    // The preview stays in the chat. The full PNG is only read on request.
    const file = path.join(imageDirectory, randomUUID() + '.png');
    const thumbnail = image.resize({ width: 320 });
    const preview = thumbnail.toDataURL();
    const png = image.toPNG();
    await fs.writeFile(file, png, { mode: 0o600 });
    return { path: file, preview };
  }

  async function createImageAttachment(bytes, name, source, maxSize) {
    const decoded = nativeImage.createFromBuffer(bytes);
    const stored = await storeImage(scaleAttachment(decoded, maxSize));
    return { id: randomUUID(), ...stored, name, source };
  }

  function restoreMessageImage(preview) {
    const data = /^data:image\/(?:png|jpeg);base64,([A-Za-z0-9+/=]+)$/i.exec(preview);
    if (!data) throw new UiError('Could not open the saved screenshot.');
    return createImageAttachment(Buffer.from(data[1], 'base64'), 'Screen', 'screen', MAX_IMAGE_SIZE);
  }

  async function setAttachment(bytes, name, source) {
    const image = await createImageAttachment(bytes, name, source);
    const session = parts.sessions.active();
    const replaceScreens = source === 'screen' && !settingsState.preferences.multiScreenshot;
    const kept = [];
    const discarded = [];
    for (const queued of session.attachments || []) {
      if (replaceScreens && queued.source === 'screen') discarded.push(queued);
      else kept.push(queued);
    }
    kept.push(image);
    session.attachments = kept;
    for (const old of discarded) await deleteUnusedImage(old);
    parts.persistence.save();
    parts.presentation.update();
  }

  function isReferenced(file) {
    const contains = files => files?.some(item => item.path === file);
    if (attachmentsState.quickReplyAttachments.some(contains)) return true;
    return sessionsState.sessions.some(session =>
      session.messages.some(message => contains(message.images)) ||
      contains(session.attachments) || contains(session.lastPreparedRequest?.images));
  }

  async function deleteUnusedImage({ path: file }) {
    if (!file || path.dirname(file) !== imageDirectory || isReferenced(file)) return;
    try {
      await fs.rm(file, { force: true });
    } catch (error) {
      parts.presentation.report(error, 'Could not delete the attachment.');
    }
  }

  function imagesForRequest(request, session) {
    return sessionFiles(session, request, attachmentsState.quickReplyAttachments).filter(item => item.kind !== 'document');
  }

  async function checkImportFile(file) {
    const info = await fs.stat(file);
    if (!info.isFile()) throw new Error('Choose a file instead of a folder.');
    if (info.size > MAX_FILE_BYTES) throw new Error('Select a file under 20 MB.');
    return info;
  }

  async function extractDocument(file, forKnowledgeBase = false) {
    const info = await checkImportFile(file);
    const name = path.basename(file);
    const extension = extensionOf(file);
    const takesOcr = extension === 'pdf' || ocrImage(extension, macOS);
    if (!takesOcr && !DOCUMENT_EXTENSIONS.includes(extension)) {
      const bytes = await fs.readFile(file);
      if (bytes.length > MAX_FILE_BYTES) throw new Error('Select a file under 20 MB.');
      return { name, text: decodePlainText(bytes, forKnowledgeBase), mtimeMs: info.mtimeMs };
    }
    const native = macOS && takesOcr;
    const command = native ? captureBinary : windows ? 'py.exe' : linux ? 'python3' : python;
    const args = native ? ['--read-document', file] : [
      ...(windows ? ['-3'] : []), macOS ? '-EsB' : '-B', path.join(root, 'src', 'knowledge', 'extract_document.py'), file,
    ];
    if (forKnowledgeBase) args.push('--knowledge');
    try {
      const output = await runFile(command, args, {
        timeout: takesOcr ? 180000 : 30000, maxBuffer: forKnowledgeBase ? 8000000 : 2000000, windowsHide: true,
      });
      const { text } = JSON.parse(output.stdout);
      if (!text?.trim()) throw new Error('No readable text found.');
      return { name, text: text.trim(), mtimeMs: info.mtimeMs };
    } catch (error) {
      if (takesOcr && error.killed) throw new Error('Document OCR timed out. Split the document and try again.');
      if (native && error.stdout) {
        let output;
        try { output = JSON.parse(error.stdout); } catch { /* The helper can terminate without structured output. */ }
        if (output?.message) throw new Error(output.message);
      }
      const detail = error.stderr?.match(/^ValueError: (.+)$/m)?.[1];
      if (detail) throw new Error(detail);
      if (native && error.code === 'ENOENT' && error.path === command) throw new Error('The local OCR helper is missing. Rebuild Artёmio.');
      if (windows && error.code === 'ENOENT') throw new Error('Install Python 3 with the Windows Python launcher (py.exe) to import documents.');
      if (linux && error.code === 'ENOENT') throw new Error('Install Python 3 to import documents on Linux.');
      if (error.stderr) throw new Error('Check that the file contains readable text.');
      throw error;
    }
  }

  async function readAttachment(file, source, dropped) {
    const name = path.basename(file);
    const extension = extensionOf(file);
    try {
      if (dropped) {
        if (dropped.size > MAX_FILE_BYTES || dropped.bytes?.byteLength > MAX_FILE_BYTES) throw new Error('Select a file under 20 MB.');
        if (!ArrayBuffer.isView(dropped.bytes)) throw new Error('Could not read the file. Check that it is readable and try again.');
      }
      if (IMAGE_EXTENSIONS.includes(extension)) {
        if (!dropped) await checkImportFile(file);
        const bytes = dropped ? Buffer.from(dropped.bytes) : await fs.readFile(file);
        const image = await createImageAttachment(bytes, name, source, source === 'quick-reply' ? MAX_IMAGE_SIZE : undefined);
        // Photos without readable text still work as image attachments.
        const document = await extractDocument(dropped ? image.path : file).catch(() => undefined);
        return {...image, kind:'image', ...(document && {text:document.text})};
      }
      if (dropped) {
        // A virtual file has no native path. Use only a generated file name
        // for the local document reader, never a path supplied by the page.
        const suffix = /^[a-z0-9]{1,12}$/.test(extension) ? '.' + extension : '';
        const temp = path.join(dataDir, randomUUID() + suffix);
        await fs.writeFile(temp, dropped.bytes, { flag: 'wx', mode: 0o600 });
        try {
          const { text } = await extractDocument(temp);
          return {id:randomUUID(), kind:'document', name, text};
        } finally { await fs.rm(temp, { force: true }); }
      }
      const { text } = await extractDocument(file);
      return {id:randomUUID(), kind:'document', name, text};
    } catch (error) {
      throw new UiError('Could not attach “{name}”. {detail}', {
        name, detail: errorNotice(error, 'Could not read the file. Check that it is readable and try again.'),
      }, { cause: error });
    }
  }

  async function attachFilesToChat(files) {
    if (attachmentLocked()) throw new Error('Wait until screen capture or sending finishes.');
    const session = parts.sessions.active();
    attachmentsState.capturing = true;
    parts.presentation.update();
    try {
      if (!files) {
        const result = await parts.windows.chooseFiles('Choose files to attach');
        if (result.canceled || lifecycleState.quitting) return false;
        files = result.filePaths.map(path => ({ path }));
      }
      attachmentsState.readingAttachments = true;
      parts.presentation.update();
      const failures = [];
      for (const file of files) {
        if (lifecycleState.quitting) break;
        try {
          const attachment = await readAttachment(file.path || file.name, 'file', file.path ? undefined : file);
          if (lifecycleState.quitting || session !== parts.sessions.active()) {
            if (attachment.path) await deleteUnusedImage(attachment);
            return false;
          }
          session.attachments.push(attachment);
          if (file.path) session.lastAttachmentDirectory = path.dirname(file.path);
          parts.persistence.save();
          parts.presentation.update();
        } catch (error) {
          failures.push(errorNotice(error));
        }
      }
      if (failures.length) parts.presentation.report(failures);
      return true;
    } finally {
      attachmentsState.readingAttachments = attachmentsState.capturing = false;
      parts.presentation.update();
    }
  }

  function defaultFileSearchDirectory(session) {
    const directory = [session.codexTarget?.cwd, session.claudeTarget?.cwd, session.antigravityTarget?.cwd, session.lastAttachmentDirectory, launchFolder]
      .find(folder => typeof folder === 'string' && path.isAbsolute(folder) && folder !== path.parse(folder).root);
    return directory || path.join(dataDir, 'workspace');
  }

  async function fileSearchDirectory(session) {
    const folder = session.fileSearchDirectory || defaultFileSearchDirectory(session);
    return await fs.realpath(folder).catch(() => folder);
  }

  function clearFileMentionSearch() {
    if (!attachmentsState.fileMentionSearch) return;
    attachmentsState.fileMentionSearch.controller.abort();
    attachmentsState.fileMentionSearch = undefined;
    parts.presentation.update();
  }

  async function startFileMentionSearch(sender, { requestId, sessionId, query }) {
    const session = parts.sessions.active();
    if (lifecycleState.quitting || session?.id !== sessionId || !Number.isSafeInteger(requestId) ||
        typeof query !== 'string' || query.length > 240 || /\p{Cc}/u.test(query)) return;
    attachmentsState.fileMentionSearch?.controller.abort();
    const controller = new AbortController();
    const search = attachmentsState.fileMentionSearch = { requestId, sessionId, controller, files: new Map() };
    parts.panelLayout.fitPanelControls();
    parts.presentation.update();
    const directory = await fileSearchDirectory(session);
    const excluded = await fs.realpath(dataDir).catch(() => dataDir);
    const ids = new Map();
    function publish({ nearby, elsewhere, searching }) {
      if (controller.signal.aborted || sessionId !== sessionsState.activeId || windowsState.win.isDestroyed()) return;
      const project = files => files.map(({file, name}) => {
        let id = ids.get(file);
        if (!id) { id = randomUUID(); ids.set(file, id); }
        search.files.set(id, file);
        return { id, name, directory: path.dirname(file) };
      });
      sender.send('file-mention-results', {
        requestId, sessionId, directory, nearby: project(nearby), elsewhere: project(elsewhere), searching,
      });
    }
    try {
      await searchFiles({ directory, query, excluded, signal: controller.signal, publish });
    } catch {
      publish({ nearby: [], elsewhere: [], searching: false });
    }
  }

  async function chooseFileSearchDirectory(sessionId) {
    const session = parts.sessions.active();
    if (session?.id !== sessionId || attachmentLocked() || lifecycleState.quitting) return false;
    attachmentsState.capturing = true;
    parts.presentation.update();
    try {
      const result = await dialog.showOpenDialog(windowsState.win, {
        title: parts.presentation.ui('Choose a file search folder'), defaultPath: await fileSearchDirectory(session), properties: ['openDirectory'],
      });
      if (result.canceled || !result.filePaths[0] || sessionsState.activeId !== sessionId || lifecycleState.quitting) return false;
      session.fileSearchDirectory = result.filePaths[0];
      parts.persistence.save();
      return true;
    } finally { attachmentsState.capturing = false; parts.presentation.update(); }
  }

  async function attachFileMention({ requestId, sessionId, id } = {}) {
    const search = attachmentsState.fileMentionSearch;
    const session = parts.sessions.active();
    const file = search && search.requestId === requestId && search.sessionId === sessionId ? search.files.get(id) : undefined;
    if (!file || session?.id !== sessionId || lifecycleState.quitting) return false;
    if (attachmentLocked()) throw new Error('Wait until screen capture or sending finishes.');
    attachmentsState.capturing = attachmentsState.readingAttachments = true;
    parts.presentation.update();
    try {
      if (!(await fs.lstat(file).catch(() => null))?.isFile()) {
        throw new UiError('Could not attach “{name}”. {detail}', {
          name: path.basename(file), detail: textMessage('Could not read the file. Check that it is readable and try again.'),
        });
      }
      const attachment = await readAttachment(file, 'file-mention');
      if (lifecycleState.quitting || session.id !== sessionsState.activeId) {
        if (attachment.path) await deleteUnusedImage(attachment);
        return false;
      }
      session.attachments.push(attachment);
      parts.persistence.save();
      return true;
    } finally { attachmentsState.readingAttachments = attachmentsState.capturing = false; parts.presentation.update(); }
  }

  async function editQuickReplyFiles(index, removeId) {
    parts.answers.quickReplyPrompt(index);
    if (attachmentsState.editingQuickReplyAttachments || answersState.busy || answersState.requesting) throw new Error('Wait for the current attachment change or answer.');
    attachmentsState.editingQuickReplyAttachments = true;
    const previous = attachmentsState.quickReplyAttachments[index];
    const added = [];
    try {
      let removed;
      if (removeId === undefined) {
        const result = await parts.windows.chooseFiles('Choose files to attach');
        if (result.canceled || !result.filePaths.length || lifecycleState.quitting) return;
        let documentChars = previous.reduce((total, item) => total + (item.text?.length || 0), 0);
        for (const file of result.filePaths) {
          const item = await readAttachment(file, 'quick-reply');
          added.push(item);
          documentChars += item.text?.length || 0;
          if (documentChars > ATTACHED_TEXT_LIMIT) throw new Error('Documents in one quick reply are limited to 200,000 characters.');
        }
      } else {
        removed = previous.find(item => item.id === removeId);
        if (!removed) return;
      }
      if (lifecycleState.quitting || answersState.busy || answersState.requesting) throw new Error('Wait for the current attachment change or answer.');
      attachmentsState.quickReplyAttachments[index] = [...previous.filter(item => item !== removed), ...added];
      if (!await parts.persistence.writeState()) {
        attachmentsState.quickReplyAttachments[index] = previous;
        parts.persistence.save();
        throw new Error('Could not save quick reply attachments.');
      }
      if (removed?.kind === 'image') await deleteUnusedImage(removed);
      parts.presentation.update();
    } catch (error) {
      for (const item of added) if (item.kind === 'image') await deleteUnusedImage(item);
      throw error;
    } finally {
      attachmentsState.editingQuickReplyAttachments = false;
    }
  }

  const actions = {
    'add-quick-reply-files': async (payload) => { await editQuickReplyFiles(payload); return parts.presentation.snapshot(); },
    'remove-quick-reply-file': async (payload) => { await editQuickReplyFiles(payload?.index, payload?.id ?? null); return parts.presentation.snapshot(); },
    'screen': async () => { await captureScreen(); return parts.presentation.snapshot(); },
    'image-preview': async (payload) => {
      if(typeof payload!=='string' || !payload) return null;
      const image=parts.sessions.sessionImages(parts.sessions.active()).find(item=>item.id===payload);
      if(!image?.path || path.dirname(image.path) !== imageDirectory) return null;
      const bytes=await fs.readFile(image.path).catch(()=>null);
      return bytes ? `data:image/png;base64,${bytes.toString('base64')}` : null;
    },
    'remove-image': async (payload) => {
      if(attachmentLocked()) throw new Error('Wait until screen capture or sending finishes.');
      const queue=parts.sessions.active().attachments || [];const image=queue.find(i=>i.id===payload);
      parts.sessions.active().attachments=queue.filter(i=>i!==image);
      if(image) await deleteUnusedImage(image);
      parts.persistence.save();parts.presentation.update();return parts.presentation.snapshot();
    },
    'image': async () => { await attachFilesToChat(); return parts.presentation.snapshot(); },
    'attach-file-mention': async (payload) => { return attachFileMention(payload); },
    'choose-file-search-directory': async (payload) => { return chooseFileSearchDirectory(payload); },
  };

  return {
    captureScreen, fileSearchDirectory, extractDocument, deleteUnusedImage, imagesForRequest, restoreMessageImage,
    screenshotDisplay, clearFileMentionSearch, startFileMentionSearch, attachFilesToChat, actions,
  };
}

module.exports = { createAttachments };
