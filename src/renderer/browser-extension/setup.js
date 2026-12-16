const chrome = globalThis.chrome;
const russian = navigator.language.toLowerCase().startsWith('ru');
const allow = document.getElementById('allow');
const status = document.getElementById('status');
if (russian) {
  document.documentElement.lang = 'ru';
  document.title = 'Настройка микрофона Artёmio';
  document.querySelector('h1').textContent = 'Подключите микрофон к Artёmio';
  document.getElementById('description').textContent = 'Разрешите браузеру использовать микрофон для записей, которые вы запускаете в Artёmio. После настройки эту вкладку можно закрыть.';
  allow.textContent = 'Разрешить доступ к микрофону';
}

allow.onclick = async () => {
  allow.disabled = true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach(track => track.stop());
    await chrome.storage.local.set({ enabled: true });
    status.textContent = russian ? 'Готово. Запускайте запись в Artёmio.' : 'Ready. Start recording in Artёmio.';
  } catch {
    await chrome.storage.local.set({ enabled: false });
    status.textContent = russian ? 'Проверьте доступ к микрофону в браузере и настройках macOS.' : 'Check microphone access in the browser and macOS settings.';
  } finally { allow.disabled = false; }
};
