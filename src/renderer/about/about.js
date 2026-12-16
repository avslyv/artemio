const params = new URLSearchParams(location.search);
const locale = ArtemioI18n.resolveLocale(params.get('locale'));
const ui = ArtemioI18n.translator(locale);
const name = document.getElementById('app-name');
const version = params.get('version');
name.textContent = params.get('app') || name.textContent;
document.title = ui('About {app}', {app: name.textContent});
if (version) document.getElementById('app-version').textContent = ui('Version {version}', {version});
document.getElementById('app-author').textContent = ui('Created by {author}', {author: 'Artem Vasilyev'});
ArtemioI18n.localizeDocument(document, locale);

const dialog = document.querySelector('dialog');
const body = document.getElementById('page-body');
const source = document.getElementById('source');
const showSource = document.getElementById('show-source');
const showLicenses = document.getElementById('show-licenses');
const error = document.getElementById('page-error');

function renderNotices(markdown) {
  const fragment = window.DOMPurify.sanitize(window.marked.parse(markdown), {
    RETURN_DOM_FRAGMENT: true,
    ALLOWED_TAGS: ['p', 'h1', 'h2', 'h3', 'ul', 'li', 'a', 'strong', 'em', 'code'],
    ALLOWED_ATTR: ['href'],
  });
  // Relative links belong to the source repository. Local texts are in the licenses folder.
  for (const link of fragment.querySelectorAll('a')) {
    if (!link.href.startsWith('https://')) link.replaceWith(...link.childNodes);
  }
  body.replaceChildren(fragment);
}

async function openPage(button) {
  const page = button.dataset.page;
  document.getElementById('page-title').textContent = button.textContent;
  error.hidden = source.hidden = body.hidden = showLicenses.hidden = true;
  dialog.showModal();
  try {
    const data = await window.aboutResource(page);
    if (page === 'source') {
      document.getElementById('source-version').textContent = data || name.textContent + ' ' + version;
      showSource.textContent = ui(data ? 'Show source archive' : 'Open source folder');
      source.hidden = false;
    } else {
      body.classList.toggle('markdown', page === 'notices');
      if (page === 'notices') renderNotices(data);
      else body.textContent = data;
      body.hidden = false;
      showLicenses.hidden = page !== 'notices';
      body.scrollTop = 0;
    }
  } catch {
    error.hidden = false;
  }
}

for (const button of document.querySelectorAll('[data-page]')) {
  button.addEventListener('click', () => openPage(button));
}
for (const button of [showSource, showLicenses]) {
  button.addEventListener('click', async () => {
    error.hidden = true;
    try { await window.aboutResource(button.id); }
    catch { error.hidden = false; }
  });
}
window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !dialog.open && !event.repeat) window.close();
});
