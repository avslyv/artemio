window.linkNoteSources = function linkNoteSources(root, session, locale, t, showEntry) {
  const groups = session.transcriptGroups || [];
  const entries = new Map();
  for (const group of groups) for (const key of group.keys) entries.set(key, group);
  const clock = new Intl.DateTimeFormat(locale, {hour:'2-digit', minute:'2-digit', second:'2-digit'});
  function link(key, approximate = false) {
    const group = entries.get(key);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'note-source';
    button.title = group.text;
    const time = Number.isFinite(group.at) ? clock.format(new Date(group.at * 1000)) : '';
    button.textContent = t(approximate ? 'Similar utterance' : 'Source utterance') + ' ' + time;
    button.onclick = () => showEntry(key, button);
    return button;
  }

  // Work only with sanitized text. A stale or invented number must never navigate.
  function visit(parent) {
    // Replacing a marker mutates the live NodeList.
    const children = Array.from(parent.childNodes);
    for (const node of children) {
      if (node.nodeType === 1 && !node.matches('pre,code,a,button')) visit(node);
      if (node.nodeType !== 3 || !node.textContent.includes('[[T')) continue;
      const text = node.textContent;
      const fragment = document.createDocumentFragment();
      let start = 0;
      for (const match of text.matchAll(/\[\[T(\d+)\]\]/gu)) {
        const key = session.notesTranscriptKeys?.[Number(match[1]) - 1];
        fragment.append(text.slice(start, match.index));
        if (entries.has(key)) fragment.append(link(key));
        start = match.index + match[0].length;
      }
      fragment.append(text.slice(start));
      node.replaceWith(fragment);
    }
  }
  visit(root);

  // Older notes lack references. Label lexical matches explicitly as suggestions.
  const words = text => new Set(text.toLowerCase().replace(/ё/g, 'е').match(/[\p{L}\d]{4,}|\d{2,}/gu));
  let index;
  for (const item of root.querySelectorAll('li,p,td')) {
    if (item.querySelector('.note-source,li,p,pre,code')) continue;
    if (!index) {
      index = new Map();
      for (const group of groups) for (const word of words(group.text)) {
        if (!index.has(word)) index.set(word, []);
        index.get(word).push(group);
      }
    }
    const matches = new Map();
    for (const word of words(item.textContent)) {
      for (const group of index.get(word) || []) matches.set(group, (matches.get(group) || 0) + 1);
    }
    const [best, next] = [...matches].sort((a,b) => b[1] - a[1]);
    if (best?.[1] >= 2 && best[1] !== next?.[1]) item.append(' ', link(best[0].keys[0], true));
  }
};
