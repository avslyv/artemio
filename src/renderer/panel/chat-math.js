(() => {
  const { marked, katex } = window;
  if (!katex) return;

  const blockOpening = /^ {0,3}(\$\$(?!\$)|\\\[|\\begin\{(align(?:at)?\*?|equation\*?|gather\*?|CD)\})/u;
  const blockOpeningInText = new RegExp(blockOpening.source, 'gmu');
  const inlineOpening = /^(\${1,2}|\\[([])/u;
  const mathOptions = { trust: false, strict: 'ignore', maxSize: 50, maxExpand: 1000 };

  function readMath(source, open, close) {
    const singleDollar = open === '$';
    const backslashDelimited = open === '\\(' || open === '\\[';
    if (singleDollar && /^\s/u.test(source[1] || '')) return;
    let depth = 0;
    for (let index = open.length; index < source.length; index++) {
      const character = source[index];
      if (depth <= 0 && source.startsWith(close, index)) {
        const end = index + close.length;
        if (singleDollar && (/\s/u.test(source[index - 1]) || /[\d$]/u.test(source[end] || ''))) return;
        const text = source.slice(open.length, index).trim();
        if (text) return { text, raw: source.slice(0, end) };
        return;
      }
      if (depth <= 0 && backslashDelimited && source.startsWith(open, index)) return;
      if (character === '\\') index++;
      else if (character === '{') depth++;
      else if (character === '}') depth--;
    }
  }

  function blockToken(source, match) {
    const [opening, open, environment] = match;
    const indent = opening.length - open.length;
    const close = environment ? `\\end{${environment}}` : open === '$$' ? '$$' : '\\]';
    const formula = readMath(source.slice(indent), open, close);
    if (!formula) return;
    const rawLength = indent + formula.raw.length;
    const trailing = /^[\t ]*(?:\n|$)/u.exec(source.slice(rawLength));
    if (!trailing) return;
    return {
      type: 'artemioMathBlock', raw: source.slice(0, rawLength + trailing[0].length),
      text: environment ? formula.raw : formula.text, display: true,
    };
  }

  function escape(value) {
    return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  }

  function renderToken({ raw, text, display }) {
    const className = display ? 'chat-math chat-math-display' : 'chat-math';
    return `<span class="${className}" data-artemio-latex="${escape(text)}">${escape(raw.trim())}</span>`;
  }

  marked.use({ extensions: [{
    name: 'artemioMathBlock', level: 'block',
    start(source) {
      for (const match of source.matchAll(blockOpeningInText)) {
        if (blockToken(source.slice(match.index), match)) return match.index;
      }
    },
    tokenizer(source) {
      const match = blockOpening.exec(source);
      if (match) return blockToken(source, match);
    },
    renderer: renderToken,
  }, {
    name: 'artemioMathInline', level: 'inline',
    start: source => source.search(/\$|\\[([]/u),
    tokenizer(source) {
      if (this.lexer.state.inRawBlock) return;
      const open = inlineOpening.exec(source)?.[0];
      if (!open) return;
      const close = open === '\\(' ? '\\)' : open === '\\[' ? '\\]' : open;
      const formula = readMath(source, open, close);
      if (formula) return { type: 'artemioMathInline', ...formula, display: open === '$$' || open === '\\[' };
    },
    renderer: renderToken,
  }] });

  window.renderArtemioMath = container => {
    for (const element of container.querySelectorAll('.chat-math[data-artemio-latex]')) {
      const source = element.getAttribute('data-artemio-latex');
      element.removeAttribute('data-artemio-latex');
      const output = document.createElement('span');
      try {
        // The DOM API applies KaTeX's layout styles under the panel's strict style CSP.
        katex.render(source, output, { ...mathOptions, displayMode: element.classList.contains('chat-math-display') });
        element.replaceChildren(...output.childNodes);
      } catch (error) {
        if (!(error instanceof katex.ParseError)) throw error;
      }
    }
  };
})();
