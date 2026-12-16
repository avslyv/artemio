window.createArtemioChatSearch = function createChatSearch({ $, t }) {
  let chatMatches = [], chatMatchIndex = 0, searchPreviousFocus;

  function findChatMatches(query) {
    if (!query) return [];
    const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
    const matches = [];
    let text = '', segments = [];

    function finishBlock() {
      let first = 0;
      for (const match of text.matchAll(pattern)) {
        const start = match.index, end = start + match[0].length;
        while (segments[first].end <= start) first++;
        let last = first;
        while (segments[last].end < end) last++;
        const range = document.createRange();
        range.setStart(segments[first].node, start - segments[first].start);
        range.setEnd(segments[last].node, end - segments[last].start);
        matches.push(range);
      }
      text = '';
      segments = [];
    }

    function collect(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        segments.push({ node, start: text.length, end: text.length + node.length });
        text += node.data;
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE || node.matches('[hidden], button, svg, .katex-mathml, .code-block-toolbar, details:not([open])')) return;
      const block = node.matches('address, article, aside, blockquote, br, dd, div, dl, dt, figure, figcaption, h1, h2, h3, h4, h5, h6, hr, li, ol, p, pre, section, table, td, th, ul, .chat-math-display');
      if (block) finishBlock();
      for (const child of node.childNodes) collect(child);
      if (block) finishBlock();
    }

    for (const body of $('messages').querySelectorAll('.message > :is(.text, .markdown)')) collect(body);
    return matches;
  }

  function showChatMatch(scroll = false) {
    const total = chatMatches.length;
    const status = $('chat-search-count');
    const label = total ? t('{current} of {total}', { current: chatMatchIndex + 1, total })
      : $('chat-search-input').value.trim() ? t('No matches') : '';
    if (status.textContent !== label) status.textContent = label;
    $('chat-search-prev').disabled = $('chat-search-next').disabled = total < 2;
    const active = chatMatches[chatMatchIndex];
    if (!active) {
      CSS.highlights.delete('chat-current-match');
      return;
    }
    const highlight = new Highlight(active);
    highlight.priority = 1;
    CSS.highlights.set('chat-current-match', highlight);
    if (!scroll) return;

    const rect = active.getClientRects()[0];
    if (!rect) return;
    const content = $('content');
    content.scrollTop += rect.top - content.getBoundingClientRect().top - (content.clientHeight - rect.height) / 2;
    const scroller = active.startContainer.parentElement.closest('pre, table, .chat-math-display');
    if (scroller && scroller.scrollWidth > scroller.clientWidth) {
      const bounds = scroller.getBoundingClientRect();
      if (rect.left < bounds.left || rect.right > bounds.right) {
        scroller.scrollLeft += rect.left - bounds.left - scroller.clientWidth / 4;
      }
    }
  }

  function updateChatSearch(reset = false) {
    if ($('chat-search').hidden) return;
    chatMatches = findChatMatches($('chat-search-input').value.trim());
    chatMatchIndex = reset ? 0 : Math.min(chatMatchIndex, Math.max(0, chatMatches.length - 1));
    const highlights = new Highlight();
    for (const match of chatMatches) highlights.add(match);
    CSS.highlights.set('chat-match', highlights);
    showChatMatch(reset);
  }

  function stepChatMatch(step) {
    if (!chatMatches.length) return;
    chatMatchIndex = (chatMatchIndex + step + chatMatches.length) % chatMatches.length;
    showChatMatch(true);
  }

  function open() {
    if ($('chat-search').hidden) searchPreviousFocus = document.activeElement;
    $('chat-search').hidden = false;
    searchInput.focus();
    searchInput.select();
  }

  function closeChatSearch(restoreFocus = false) {
    if ($('chat-search').hidden) return;
    $('chat-search').hidden = true;
    $('chat-search-input').value = '';
    $('chat-search-count').textContent = '';
    $('chat-search-prev').disabled = $('chat-search-next').disabled = true;
    CSS.highlights.delete('chat-match');
    CSS.highlights.delete('chat-current-match');
    chatMatches = [];
    chatMatchIndex = 0;
    if (restoreFocus) (searchPreviousFocus?.isConnected && searchPreviousFocus !== document.body ? searchPreviousFocus : $('question')).focus({ preventScroll: true });
    searchPreviousFocus = undefined;
  }

  const searchInput = $('chat-search-input');
  searchInput.oninput = () => updateChatSearch(true);
  $('chat-search-prev').onclick = () => stepChatMatch(-1);
  $('chat-search-next').onclick = () => stepChatMatch(1);
  $('chat-search-close').onclick = () => closeChatSearch(true);

  function handleKey(event) {
    if (!$('chat-search').hidden && event.key === 'Escape') {
      event.preventDefault();
      closeChatSearch(true);
      return true;
    }
    if (event.target === searchInput && event.key === 'Enter') {
      event.preventDefault();
      stepChatMatch(event.shiftKey ? -1 : 1);
      return true;
    }
    return false;
  }

  return { open, close: closeChatSearch, update: updateChatSearch, handleKey };
};
