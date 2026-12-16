const { readFile, access } = require('node:fs/promises');
const path = require('node:path');
const { SOURCE_ARCHIVE } = require('../shared/branding.cjs');

// Keep file paths private to the main process. The renderer can only select a resource.
function bindAbout(contents, root, packaged, shell) {
  const licenses = path.join(root, 'licenses');
  contents.ipc.handle('about-resource', async (event, action) => {
    if (event.senderFrame !== contents.mainFrame) throw new Error('Invalid About frame');
    switch (action) {
      case 'license':
        return readFile(path.join(root, 'LICENSE'), 'utf8');
      case 'notices': {
        const files = [path.join(root, 'THIRD_PARTY_NOTICES.md'),
          path.join(licenses, packaged ? 'NOTICE.md' : 'common/NOTICE.md')];
        const texts = await Promise.all(files.map(file => readFile(file, 'utf8')));
        return texts.join('\n\n');
      }
      case 'source':
        return packaged ? SOURCE_ARCHIVE : '';
      case 'show-source':
        if (packaged) {
          const archive = path.join(root, SOURCE_ARCHIVE);
          await access(archive);
          shell.showItemInFolder(archive);
        } else if (await shell.openPath(root)) throw new Error('Cannot open source folder');
        break;
      case 'show-licenses':
        if (await shell.openPath(licenses)) throw new Error('Cannot open licenses folder');
        break;
      default:
        throw new Error('Unknown About resource');
    }
  });
}

module.exports = { bindAbout };
