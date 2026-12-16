window.createArtemioCodeBlockControls = function createCodeBlockControls({ $, act, t, getState, updateOptions, copyIcon, copyWithFeedback, sanitize }) {
  const renderedBlocks = new WeakMap();

  const codeCopyTargets = new WeakMap();
  const codeLanguageTargets = new WeakMap();
  // GitHub Octoverse 2026 top languages. The picker uses Bash for Shell.
  const popularCodeLanguages = new Set(['bash', 'cpp', 'csharp', 'go', 'hcl', 'java', 'javascript', 'php', 'python', 'typescript']);
  let codeLanguageTarget, pendingCodeLanguageTarget;
  function addCodeBlockControls(markdownElement, sessionId, messageIndex) {
    return Array.from(markdownElement.querySelectorAll('pre > code:only-child'), (code, blockIndex) => {
      const pre = code.parentElement;
      const block = document.createElement('div');
      const toolbar = document.createElement('div');
      const copy = document.createElement('button');
      block.className = 'code-block';
      toolbar.className = 'code-block-toolbar';
      copy.className = 'code-copy';
      copy.type = 'button';
      copy.innerHTML = copyIcon;
      copy.title = t('Copy code');
      copy.setAttribute('aria-label', copy.title);
      const fenceIndex = Number(code.dataset.artemioCodeIndex);
      const target = { sessionId, messageIndex, blockIndex, fenceIndex, code, markup: code.innerHTML, classes: code.className, selectedVersion: 0 };
      if (window.ArtemioCode) {
        const button = document.createElement('button');
        button.className = 'code-language-button';
        button.type = 'button';
        button.setAttribute('aria-haspopup', 'dialog');
        button.title = t('Choose code language');
        target.button = button;
        codeLanguageTargets.set(button, target);

        const navigation = document.createElement('div');
        navigation.className = 'code-version-nav';
        navigation.setAttribute('role', 'group');
        navigation.setAttribute('aria-label', t('Code history'));
        const count = document.createElement('span');
        count.className = 'code-version-count';
        count.setAttribute('aria-live', 'polite');
        const [previous, next] = [
          [-1, '‹', 'Previous code version'],
          [1, '›', 'Next code version'],
        ].map(([step, character, label]) => {
          const arrow = document.createElement('button');
          arrow.type = 'button';
          arrow.textContent = character;
          arrow.title = t(label);
          arrow.setAttribute('aria-label', arrow.title);
          arrow.onclick = () => act('select-code-version', { sessionId, messageIndex, fenceIndex, step });
          return arrow;
        });
        navigation.append(previous, count, next);
        target.navigation = { element: navigation, previous, count, next };
        toolbar.append(button, navigation);
      }
      toolbar.append(copy);
      pre.replaceWith(block);
      block.append(toolbar, pre);
      codeCopyTargets.set(copy, code);
      return target;
    });
  }
  function codeLanguageLabel(language) {
    return t(language === 'plain' ? 'Plain text' : window.ArtemioCode.languageName(language) || 'Unknown language');
  }
  function updateCodeBlockLanguage(target, history, working) {
    if (!target.button) return;
    const { code, markup, classes } = target;
    const original = window.ArtemioCode.languageId(classes.split(/\s+/).find(name => name.startsWith('language-'))?.slice(9));
    const selected = history?.selected || 0;
    const version = selected ? history.versions[selected - 1] : undefined;
    if (selected !== target.selectedVersion) {
      if (version) {
        const text = version.code + '\n';
        const highlighted = window.ArtemioCode.highlight(text, version.language);
        code.className = highlighted === null ? '' : `language-${version.language}`;
        if (highlighted === null) code.textContent = text;
        else code.innerHTML = sanitize(highlighted, { ALLOWED_TAGS: ['span'], ALLOWED_ATTR: ['class'], ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false });
      } else {
        code.className = classes;
        code.innerHTML = markup;
      }
    }
    target.originalLanguage = original;
    target.language = version?.language || original;
    const { element, previous, count, next } = target.navigation;
    const total = (history?.versions.length || 0) + 1;
    element.hidden = total < 2;
    previous.disabled = selected === 0;
    next.disabled = selected >= total - 1;
    const position = `${selected + 1} / ${total}`;
    if (count.textContent !== position) count.textContent = position;
    target.button.textContent = codeLanguageLabel(target.language);
    target.button.disabled = working;
    target.selectedVersion = selected;
    target.history = history;
  }
  let codeStatusMessage = '';
  function codeLanguageStatus(message = '') {
    codeStatusMessage = message;
    const status = $('code-language-status');
    status.hidden = !message;
    status.textContent = message ? t(message) : '';
  }
  function updateCodeLanguageActions() {
    const state = getState();
    const target = codeLanguageTarget;
    const list = $('code-language-list');
    const pending = !!pendingCodeLanguageTarget;
    const chatLanguage = state?.session.codeLanguage || '';
    const chatLabel = t('In this chat: {language}', { language: chatLanguage ? codeLanguageLabel(chatLanguage) : t('Auto') });
    if ($('chat-code-language').textContent !== chatLabel) $('chat-code-language').textContent = chatLabel;
    $('code-language-search').disabled = pending;
    $('code-language-version').disabled = pending;
    list.disabled = pending;
    $('remember-code-language').disabled = pending || list.selectedIndex < 0 || list.value === chatLanguage;
    $('regenerate-code').disabled = pending || !target || !Number.isInteger(target.fenceIndex)
      || !list.value || list.value === target.language
      || !state?.connected || state.busy || state.requesting || state.capturing || state.connecting;
  }
  function renderCodeLanguageChoices(selected) {
    const query = $('code-language-search').value.trim().toLowerCase();
    const list = $('code-language-list');
    const allLanguages = window.ArtemioCode.choices.map(choice => ({ ...choice, name: t(choice.name) }));
    const choices = [...allLanguages, { id: '', name: t('Auto') }]
      .filter(choice => choice.name.toLowerCase().includes(query) || choice.search?.includes(query));
    const makeOption = ({ id, name }) => {
      const option = document.createElement('option');
      option.value = id;
      option.textContent = name;
      return option;
    };
    const options = choices.map(makeOption);
    if (query) {
      const exact = choices.find(choice => choice.name.toLowerCase() === query || choice.search?.split(' ').includes(query));
      list.replaceChildren(...options);
      list.value = exact?.id ?? (choices.some(choice => choice.id === selected) ? selected : choices[0]?.id ?? '');
    } else {
      const popular = allLanguages.filter(({ id }) => popularCodeLanguages.has(id)).map(makeOption);
      list.replaceChildren(...popular, document.createElement('hr'), ...options);
      list.selectedIndex = -1;
      list.scrollTop = 0;
    }
    updateCodeLanguageActions();
    codeLanguageStatus(choices.length ? '' : 'No matching languages');
  }
  function showCodeLanguageDialog(target) {
    codeLanguageTarget = target;
    $('code-language-search').value = '';
    const versions = target.history?.versions || [];
    $('code-language-history').hidden = !versions.length;
    const choices = [
      [0, t('Original · {language}', { language: codeLanguageLabel(target.originalLanguage) })],
      ...versions.map(({ language }, i) => [i + 1, `${i + 2}. ${codeLanguageLabel(language)}`]),
    ];
    updateOptions($('code-language-version'), choices, String(target.selectedVersion));
    renderCodeLanguageChoices();
    $('code-language-dialog').showModal();
  }
  function closeCodeLanguageDialog() {
    if (pendingCodeLanguageTarget && pendingCodeLanguageTarget === codeLanguageTarget) void act('cancel-code-generation');
    codeLanguageTarget = undefined;
    const dialog = $('code-language-dialog');
    if (dialog.open) dialog.close();
  }

  $('code-language-search').oninput = () => renderCodeLanguageChoices($('code-language-list').value);
  $('code-language-search').onkeydown = event => {
    if (event.key === 'ArrowDown') { event.preventDefault(); $('code-language-list').focus(); }
  };
  $('code-language-list').onkeydown = event => {
    if (event.key === 'Enter') { event.preventDefault(); $('code-language-form').requestSubmit(); }
  };
  $('code-language-list').onchange = updateCodeLanguageActions;
  $('cancel-code-language').onclick = closeCodeLanguageDialog;
  $('code-language-dialog').oncancel = event => { event.preventDefault(); closeCodeLanguageDialog(); };
  $('code-language-dialog').onclose = () => { if (!$('code-language-dialog').open) codeLanguageTarget = undefined; };
  async function changeCodeBlock(action, value) {
    const target = codeLanguageTarget;
    if (!target || pendingCodeLanguageTarget) return;
    const { sessionId, messageIndex, blockIndex, fenceIndex } = target;
    const article = $('messages').children[messageIndex];
    const currentBlock = article && renderedBlocks.get(article)?.blocks[blockIndex];
    if (currentBlock !== target) return;
    const generating = action === 'regenerate-code';
    if (generating) {
      pendingCodeLanguageTarget = target;
      codeLanguageStatus('Regenerating code…');
      updateCodeLanguageActions();
    }
    try {
      const result = await act(action, { sessionId, messageIndex, fenceIndex, ...value });
      if (generating) pendingCodeLanguageTarget = undefined;
      if (codeLanguageTarget === target && result?.ok && result.value) {
        if (action !== 'chat-code-language') return closeCodeLanguageDialog();
        codeLanguageStatus();
        updateCodeLanguageActions();
        return;
      }
    } catch {
      if (generating) pendingCodeLanguageTarget = undefined;
    }
    updateCodeLanguageActions();
    if (codeLanguageTarget === target) {
      const errors = {
        'regenerate-code': 'Could not regenerate the code. Try again.',
        'select-code-version': 'Could not open this code version.',
        'chat-code-language': 'Could not save the code language for this chat.',
      };
      codeLanguageStatus(errors[action]);
    }
  }
  $('code-language-version').onchange = event => changeCodeBlock('select-code-version', { version: Number(event.target.value) });
  $('remember-code-language').onclick = () => changeCodeBlock('chat-code-language', { language: $('code-language-list').value });
  $('code-language-form').onsubmit = event => {
    event.preventDefault();
    if (!$('regenerate-code').disabled) return changeCodeBlock('regenerate-code', { language: $('code-language-list').value });
  };

  function prepare(article, markdown, key, sessionId, messageIndex, message, hasPreviousMarkup) {
    let rendered = renderedBlocks.get(article);
    const changed = !hasPreviousMarkup || rendered?.key !== key;
    if (changed) {
      rendered = { key, blocks: addCodeBlockControls(markdown, sessionId, messageIndex) };
      renderedBlocks.set(article, rendered);
    }
    rendered.blocks.forEach(block => {
      updateCodeBlockLanguage(block, message.codeVersions?.[block.fenceIndex], message.state === 'working');
    });
    return changed;
  }

  function renderDialog(languageChanged) {
    if (!codeLanguageTarget) return;
    if (languageChanged) {
      renderCodeLanguageChoices($('code-language-list').value);
      codeLanguageStatus(codeStatusMessage);
    }
    updateCodeLanguageActions();
  }

  function openFor(button) {
    const target = codeLanguageTargets.get(button);
    if (!target) return false;
    showCodeLanguageDialog(target);
    return true;
  }

  function copyFor(button) {
    const code = codeCopyTargets.get(button);
    if (code) return copyWithFeedback(button, code.textContent, 'Copy code', 'Code copied');
  }

  return {
    prepare, renderDialog, openFor, copyFor,
    close: closeCodeLanguageDialog,
    get open() { return $('code-language-dialog').open; },
  };
};
