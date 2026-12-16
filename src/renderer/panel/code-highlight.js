import { codeLanguageChoices, codeLanguageId, codeLanguageName, highlightCode, renderCode } from './code-highlighting.mjs';

const fallback = new window.marked.Renderer();
window.marked.use({ renderer: {
  code(token) {
    const markup = renderCode(token) || fallback.code(token);
    return Number.isInteger(token.artemioCodeIndex)
      ? markup.replace('<code', `<code data-artemio-code-index="${token.artemioCodeIndex}"`)
      : markup;
  },
} });
window.ArtemioCode = { choices: codeLanguageChoices, languageId: codeLanguageId, languageName: codeLanguageName, highlight: highlightCode };
