window.createArtemioChatMessages = function createChatMessages({
  $, act, getLocale, getState, t, escape, markdown, providerName, imageThumbnail, imagePreview, codeBlocks, copyWithFeedback, copyIcon, onRender,
}) {
  const { modeName, count, renderMessage, chatMessageText } = ArtemioI18n;
  const container = $('messages');
  let displayedSession, messagesKey = '', timingPopup;

  function closeTiming() {
    if (timingPopup?.isConnected) timingPopup.hidePopover();
    timingPopup = undefined;
  }
  $('content').addEventListener('scroll', closeTiming);

  function messageImages(message) {
    return message?.images?.length ? message.images : message?.image ? [{ preview: message.image, source: 'screen' }] : [];
  }

  function answerVersionNav({ versionIndex, versionCount }, messageIndex) {
    if (!(versionCount > 1)) return '';
    const arrow = (step, glyph, label, disabled) => {
      const description = escape(t(label));
      return `<button type="button" data-answer-index="${messageIndex}" data-answer-version-step="${step}" aria-label="${description}" title="${description}" ${disabled ? 'disabled' : ''}>${glyph}</button>`;
    };
    return `<div class="response-version-nav" role="group" aria-label="${escape(t('Answer versions'))}">
      ${arrow(-1, '‹', 'Previous answer version', versionIndex === 0)}
      <span class="response-version-count" aria-live="polite">${versionIndex + 1}/${versionCount}</span>
      ${arrow(1, '›', 'Next answer version', versionIndex === versionCount - 1)}
    </div>`;
  }

  function responseProvider(message, index) {
    const name = message.live ? 'GPT Live' : message.provider ? providerName(message.provider) : '';
    const model = escape(message.model);
    if (!Number.isFinite(message.responseTiming?.totalMs)) {
      return name ? `<span class="response-provider" title="${model}">${escape(name)}</span>` : '';
    }
    const id = `response-timing-${index}`;
    const title = t('Response time');
    const label = escape([name || message.model, title].filter(Boolean).join(' · '));
    return `<button type="button" class="response-provider" popovertarget="${id}" data-timing="${index}"
        aria-label="${label}" title="${escape([message.model, title].filter(Boolean).join(' · '))}">
        ${escape(name || message.model || title)}<svg aria-hidden="true" viewBox="0 0 12 12"><path d="m3 4.5 3 3 3-3"/></svg>
      </button>
      <div id="${id}" class="response-timing" popover="auto" role="group" aria-label="${label}"></div>`;
  }

  function timingContent({ responseTiming: timing, model }, id) {
    const duration = ms => t('{seconds} s', { seconds: ms / 1000 });
    const speech = Number.isFinite(timing.speechTotalMs);
    // Display measurements start with the request, even when the last utterance ended earlier.
    const offset = speech ? timing.speechTotalMs - timing.totalMs : 0;
    const fromStart = ms => Number.isFinite(ms) ? ms + offset : undefined;
    const first = fromStart(timing.firstPaintMs);
    const full = fromStart(timing.fullPaintMs);
    const measured = Number.isFinite(first) || Number.isFinite(full);
    const metric = (key, ms) => Number.isFinite(ms) ? `<dt>${t(key)}</dt><dd>${duration(ms)}</dd>` : '';
    const display = measured ? `
      <p>${t(speech ? 'Measured from the end of the last utterance.' : 'Measured from when the request was submitted.')}</p>
      <dl>${metric('First words on screen', first)}${metric('Full answer on screen', full)}</dl>
      ${full > first ? `<p>${t('The rest of the answer took another {duration} to appear.', { duration: duration(full - first) })}</p>` : ''}`
      : `<p>${t('Display time was not recorded.')}</p>`;
    const row = (key, start, end) => `<tr><th scope="row">${t(key)}</th>
      <td>${Number.isFinite(start) ? duration(start) : '—'}</td><td>${duration(end)}</td></tr>`;
    const received = `<table>
      <thead><tr><th scope="col">${t('Measured from')}</th><th scope="col">${t('First words')}</th><th scope="col">${t('Full response')}</th></tr></thead>
      <tbody>${speech ? row('From speech end', timing.speechFirstMs, timing.speechTotalMs) : ''}
        ${row('From request', timing.firstMs, timing.totalMs)}</tbody>
      </table>`;
    const heading = t('When Artёmio received the answer');
    const review = timing.reviewMs ? t('Time spent on confirmation ({duration}) is excluded.', { duration: duration(timing.reviewMs) }) : '';
    return `<div class="timing-header"><strong>${t('Response time')}</strong><span>${escape(model)}</span>
        <button type="button" popovertarget="${id}" popovertargetaction="hide" aria-label="${t('Close')}">×</button></div>
      ${display}
      ${review ? `<p>${review}</p>` : ''}
      ${measured ? `<details><summary>${heading}</summary>${received}</details>` : `<strong>${heading}</strong>${received}`}`;
  }

  function responseActions(message, index, retry, voice) {
    const buttons = [answerVersionNav(message, index)];
    if (message.text?.trim()) {
      const title = t('Copy response');
      buttons.push(`<button class="response-copy" data-copy="${index}" title="${title}" aria-label="${title}">${copyIcon}</button>`);
    }
    if (voice && ArtemioAnswerVoice.answerSpeechText(message)) {
      const title = escape(t('Replay answer'));
      const icon = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M11 5 6 9H3v6h3l5 4V5ZM15 9a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12"/></svg>';
      buttons.push(`<button type="button" class="response-speak" data-speak="${index}" title="${title}" aria-label="${title}">${icon}</button>`);
    }
    if (retry) {
      const title = t('Response actions');
      const menu = `<summary aria-label="${title}" title="${title}">···</summary>`;
      const button = `<button type="button" data-retry="${index}">${t('Retry request')}</button>`;
      buttons.push(`<details class="response-more">${menu}${button}</details>`);
    }
    buttons.push(responseProvider(message, index));
    return `<div class="response-actions">${buttons.join('')}</div>`;
  }

  function assistantMarkup(message, index, retry, voice) {
    const { state, text, error } = message;
    const pending = state === 'working';
    const stopped = state === 'failed' || state === 'interrupted';
    let body = '';
    if (text) body = markdown(text, pending);
    else if (!pending && !stopped) body = `<p>${t('Nothing to add right now.')}</p>`;
    const content = `<div class="markdown">${body}</div>`;
    if (pending) return content;
    let notice = '';
    if (stopped) {
      const fallback = state === 'failed' ? 'Something went wrong. Try again.' : 'Answer stopped';
      const reason = escape(renderMessage(t, error || fallback));
      notice = `<div class="message-state">${reason}</div>`;
    }
    return content + notice + responseActions(message, index, retry, voice);
  }

  function requestInfo({ context, prompt }, locale) {
    const { mode: name, modeDefaultName: defaultName, smart, screen, transcriptCount } = context;
    const summary = [];
    if (screen) summary.push(t('Viewed screen'));
    summary.push(count(locale, transcriptCount, 'transcript segments'), escape(modeName(t, { name, defaultName })));
    if (smart) summary.push(t('Smart'));
    const heading = `<summary>${summary.join(' · ')}</summary>`;
    const folders = context.projectFolders?.length
      ? [t('Project folders'), ...context.projectFolders, ''].join('\n') + '\n' : '';
    return `<details class="request-context">${heading}<pre>${escape(folders + (prompt || ''))}</pre></details>`;
  }

  function userMarkup(message, index, details, locale) {
    const { context } = message;
    const output = [`<div class="text">${escape(chatMessageText(t, message))}</div>`];
    if (details && context) output.push(requestInfo(message, locale));

    const attachments = [];
    const images = messageImages(message).map((image, position) => {
      const attributes = `data-preview-message="${index}" data-image-index="${position}"`;
      return imageThumbnail(image, position, attributes);
    }).join('');
    if (images) attachments.push(`<div class="message-images">${images}</div>`);
    if (context?.attachedDocuments?.length) {
      const documents = context.attachedDocuments.map(name => {
        const label = escape(name);
        return `<li title="${label}">${window.ArtemioFileIcon(name)}${label}</li>`;
      });
      attachments.push(`<ul class="message-documents" aria-label="${t('Attached documents')}">${documents.join('')}</ul>`);
    }
    if (attachments.length) output.push(`<div class="message-attachments">${attachments.join('')}</div>`);

    if (context?.knowledgeSources?.length) {
      const sources = context.knowledgeSources.map(({ id, name, number }) => {
        const label = t('[{id}] {name} · excerpt {number}', { id, name, number });
        return `<li>${escape(label)}</li>`;
      });
      const heading = `<summary>${t('Knowledge base sources')}</summary>`;
      output.push(`<details class="request-context knowledge-sources">${heading}<ul>${sources.join('')}</ul></details>`);
    }
    return output.join('');
  }

  function messageElement(index, role, latest) {
    const existing = container.children[index];
    const article = existing ?? document.createElement('article');
    if (!existing) container.appendChild(article);
    article.className = 'message ' + role;
    if (!latest) article.style.minHeight = '';
    return article;
  }

  function updateResponseControls(article, replacement) {
    // The Markdown subtree owns selection, scroll and code controls across updates.
    for (const selector of ['.message-state', '.response-actions']) {
      const current = article.querySelector(selector);
      const incoming = replacement.querySelector(selector);
      current?.remove();
      if (incoming) article.appendChild(incoming);
    }
  }

  function restoreVersionFocus(nav, step) {
    if (step) {
      const selector = `[data-answer-version-step="${step}"]:enabled`;
      const button = nav.querySelector(selector) || nav.querySelector('button:enabled');
      button?.focus({ preventScroll: true });
    }
    nav.scrollIntoView({ block: 'nearest' });
  }

  function renderResponse(article, message, index, options) {
    const holder = document.createElement('div');
    holder.innerHTML = assistantMarkup(message, index, options.retry, options.voice);
    const current = article.querySelector('.markdown');
    const incoming = holder.querySelector('.markdown');
    const key = options.locale + '\n' + incoming.innerHTML;
    const changed = codeBlocks.prepare(article, incoming, key, options.sessionId, index, message, current !== null);
    if (changed) window.renderArtemioMath?.(incoming);
    if (!current) {
      article.replaceChildren(...holder.childNodes);
      return;
    }
    const before = article.querySelector('.response-version-count');
    const after = holder.querySelector('.response-version-count');
    const switched = before && after && before.textContent !== after.textContent;
    const focus = article.contains(document.activeElement) ? document.activeElement.dataset.answerVersionStep : undefined;
    if (changed) current.replaceChildren(...incoming.childNodes);
    updateResponseControls(article, holder);
    if (switched) restoreVersionFocus(after.parentElement, focus);
  }

  function retryAllowed(session, index, lastTurn) {
    const preceding = session.messages[index - 1];
    if (preceding?.role === 'user' && !preceding.transcriptQuote) return true;
    return index === lastTurn && Boolean(session.lastPreparedRequest);
  }

  function render(snapshot) {
    const { session, preferences, windows, linux } = snapshot;
    const { messages, id } = session;
    const locale = getLocale();
    const details = preferences?.showRequestDetails;
    const voice = !snapshot.live && Boolean(preferences?.speakAnswers) && !windows && !linux;
    const key = JSON.stringify([id, messages, details, voice, !!snapshot.live, locale]);
    if (key === messagesKey) return;
    if (displayedSession !== id) {
      codeBlocks.close();
      container.replaceChildren();
      displayedSession = id;
      imagePreview.close(false);
    }
    $('welcome').hidden = messages.length > 0;
    const lastTurn = messages.findLastIndex(item => !item.transcriptQuote);
    for (const [index, item] of messages.entries()) {
      const node = messageElement(index, item.role, index + 1 === messages.length);
      const assistant = item.role === 'assistant';
      const retry = assistant && !item.live && !snapshot.live && retryAllowed(session, index, lastTurn);
      const fingerprint = JSON.stringify([item, details, retry, assistant && voice, locale]);
      if (node.dataset.signature === fingerprint) continue;
      if (item.role === 'user') node.innerHTML = userMarkup(item, index, details, locale);
      else renderResponse(node, item, index, { retry, voice, locale, sessionId: id });
      node.dataset.signature = fingerprint;
    }
    while (messages.length < container.children.length) container.lastElementChild.remove();
    onRender(session);
    messagesKey = key;
  }

  container.onclick = async event => {
    const state = getState();
    const provider = event.target.closest('#messages > .message.assistant > .response-actions > [data-timing]');
    if (provider) {
      const popup = provider.nextElementSibling;
      if (!popup.hasChildNodes()) {
        popup.innerHTML = timingContent(state.session.messages[Number(provider.dataset.timing)], popup.id);
        popup.onbeforetoggle = event => { timingPopup = event.newState === 'open' ? popup : undefined; };
      }
      return;
    }
    if (codeBlocks.openFor(event.target.closest('.code-language-button'))) return;
    const retry = event.target.closest('#messages > .message.assistant > .response-actions > .response-more > [data-retry]');
    if (retry) {
      retry.closest('details').open = false;
      return act('retry', { sessionId: state.session.id, messageIndex: Number(retry.dataset.retry) });
    }
    const version = event.target.closest('[data-answer-version-step]');
    if (version && !version.disabled) return act('select-answer-version', {
      sessionId: state.session.id, messageIndex: Number(version.dataset.answerIndex), step: Number(version.dataset.answerVersionStep),
    });
    const speakButton = event.target.closest('#messages > .message.assistant > .response-actions > [data-speak]');
    if (speakButton) return act('replay-answer', { sessionId: state.session.id, index: Number(speakButton.dataset.speak) });
    const thumbnail=event.target.closest('[data-preview-message]');
    if(thumbnail) {
      const index=Number(thumbnail.dataset.imageIndex);
      const message=state.session.messages[Number(thumbnail.dataset.previewMessage)];
      await imagePreview.show(messageImages(message)[index],index);
      return;
    }
    const copyCode = codeBlocks.copyFor(event.target.closest('.code-copy'));
    if (copyCode) return copyCode;
    const button = event.target.closest('[data-copy]');
    if (button) return copyWithFeedback(button, state.session.messages[Number(button.dataset.copy)].text, 'Copy response', 'Response copied');
  };

  return { render, closeTiming, get timingOpen() { return !!timingPopup?.isConnected; } };
};
