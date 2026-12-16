window.ArtemioControls = (() => {
  const entities = new Map([
    ['&', '&amp;'], ['<', '&lt;'], ['>', '&gt;'], ['"', '&quot;'], ["'", '&#39;'],
  ]);

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, symbol => entities.get(symbol));
  }

  function setOptions(select, entries, selected, asText = value => value ?? '') {
    const key = JSON.stringify(entries);
    if (key !== select.dataset.options) {
      const fragment = document.createDocumentFragment();
      for (const [value, label] of entries) {
        const option = document.createElement('option');
        option.setAttribute('value', asText(value));
        option.textContent = asText(label);
        fragment.append(option);
      }
      // A customizable select may also own a button and selectedcontent.
      for (const old of select.querySelectorAll('option')) old.remove();
      select.append(fragment);
      select.dataset.options = key;
    }
    select.value = selected;
  }

  function bindActions(act, commands) {
    for (const [id, command] of Object.entries(commands)) {
      document.getElementById(id).onclick = () => act(command);
    }
  }

  // Read at dispatch time: rendering may replace a select's options or the select itself.
  function bindSelections(act, command, fields) {
    for (const [id, field] of Object.entries(fields)) {
      document.getElementById(id).onchange = () => {
        const { value } = document.getElementById(id);
        return act(command, { [field]: value });
      };
    }
  }

  function labelButton(button, text) {
    button.setAttribute('aria-label', text);
    button.title = text;
  }

  function setPressed(button, pressed, inactiveIcon, activeIcon) {
    button.setAttribute('aria-pressed', String(pressed));
    inactiveIcon.toggleAttribute('hidden', pressed);
    activeIcon.toggleAttribute('hidden', !pressed);
  }

  return { bindActions, bindSelections, escapeHtml, labelButton, setOptions, setPressed };
})();
