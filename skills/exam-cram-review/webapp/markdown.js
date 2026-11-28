/* Protect LaTeX before Markdown parses underscores, pipes, and backslashes. */
(function (global) {
  'use strict';
  const escapeHtml = text => text.replace(/[&<>]/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[character]));
  function parse(value) {
    const source = String(value || '');
    let prefix = 'CRAMMATHPLACEHOLDER';
    while (source.includes(prefix)) prefix += 'X';
    const formulas = [];
    const protectedSource = source.replace(/(`{1,3})[\s\S]*?\1|\\\[([\s\S]*?)\\\]|\\\(([\s\S]*?)\\\)|\$\$([\s\S]*?)\$\$|\$([^\n$]*?)\$/g,
      (match, code, bracketBlock, parenInline, dollarBlock, dollarInline, offset) => {
        if (code || (offset > 0 && source[offset - 1] === '\\')) return match;
        if (bracketBlock !== undefined) match = '$$' + bracketBlock + '$$';
        else if (parenInline !== undefined) match = '$' + parenInline + '$';
        const token = `${prefix}${formulas.length}END`;
        formulas.push([token, escapeHtml(match)]);
        return token;
      });
    let html = marked.parse(protectedSource);
    for (const [token, formula] of formulas) html = html.split(token).join(formula);
    return html;
  }
  global.StudyMarkdown = {parse};
})(window);
