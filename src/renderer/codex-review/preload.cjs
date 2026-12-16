const { document, window } = globalThis;
const { ipcRenderer } = require('electron');

// Only the isolated preload can submit a decision. File names and diffs are plain text.
ipcRenderer.once('review', (_, { locale, title, source, decline, apply, changes }) => {
  document.documentElement.lang = locale;
  document.title = title;
  document.querySelector('h1').textContent = title;
  document.getElementById('source').textContent = source;
  const main = document.querySelector('main');
  for (const { name, diff, text } of changes) {
    const heading = document.createElement('h2');
    heading.textContent = name;
    main.append(heading);
    const code = document.createElement('pre');
    for (const line of (diff ?? text).replace(/\n$/, '').split('\n')) {
      const row = document.createElement('span');
      if (diff !== undefined) row.className = ({ '+': 'add', '-': 'remove', '@': 'hunk' })[line[0]] || '';
      row.textContent = line;
      code.append(row);
    }
    main.append(code);
  }

  function decide(accepted) { ipcRenderer.send('review-decision', accepted); }
  const cancel = document.getElementById('decline');
  cancel.textContent = decline;
  cancel.onclick = () => decide(false);
  const confirm = document.getElementById('apply');
  confirm.textContent = apply;
  confirm.onclick = () => decide(true);
  window.addEventListener('keydown', event => { if (event.key === 'Escape') decide(false); });
  cancel.focus();
  ipcRenderer.send('review-ready');
});
