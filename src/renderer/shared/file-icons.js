window.ArtemioFileIcon = (() => {
  const filenames = new Map();
  const extensions = new Map();
  const lightIcons = new Map();
  for (const [icon, suffixes, names, light] of window.ArtemioFileIconTheme) {
    if (suffixes) for (const suffix of suffixes.split(' ')) extensions.set(suffix, icon);
    if (names) for (const name of names.split(' ')) filenames.set(name, icon);
    if (light) lightIcons.set(icon, light);
  }

  // Office and OpenDocument variants supported by the document importer.
  for (const ext of ['docm', 'dotm', 'dotx', 'ott']) extensions.set(ext, 'word');
  for (const ext of ['xlsb', 'xltx', 'xltm', 'ots']) extensions.set(ext, 'table');
  extensions.set('otp', 'powerpoint');

  function iconId(name, kind) {
    const file = String(name ?? '').toLowerCase();
    if (filenames.has(file)) return filenames.get(file);
    // Try compound extensions before shorter ones, e.g. .d.ts before .ts.
    for (let dot = file.indexOf('.'); dot !== -1; dot = file.indexOf('.', dot + 1)) {
      const icon = extensions.get(file.slice(dot + 1));
      if (icon) return icon;
    }
    return kind === 'image' ? 'image' : 'file';
  }

  return function fileIcon(name, kind) {
    const icon = iconId(name, kind);
    const folder = '../../../node_modules/material-icon-theme/icons/';
    const image = `<img class="file-icon" src="${folder}${icon}.svg" width="16" height="16" alt="" draggable="false">`;
    const light = lightIcons.get(icon);
    if (!light) return image;
    return `<picture><source media="(prefers-color-scheme: light)" srcset="${folder}${light}.svg">${image}</picture>`;
  };
})();
