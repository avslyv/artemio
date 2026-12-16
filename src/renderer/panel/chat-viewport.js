window.createArtemioChatViewport = function createChatViewport({ $, isCompact, isCurrentView, hasSession, ensureChatView, expand }) {
  const scroller = $('content');
  const list = $('messages');
  const jump = $('jump-latest');
  const previous = $('previous-answer');
  const next = $('next-answer');
  const inset = 6;
  const verticalSpacing = 18;
  let currentTurn;
  let index = -1;
  let needsPosition = false;

  const visible = () => isCurrentView() && !isCompact();
  const answers = () => Array.from(list.querySelectorAll('.message.assistant'));

  function questionFor(answer) {
    const sibling = answer?.previousElementSibling;
    return sibling?.classList.contains('user') ? sibling : null;
  }

  function align(node, extra = 0) {
    if (!node) {
      scroller.scrollTop = 0;
      return;
    }
    const distance = node.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    scroller.scrollTop += distance - (inset + extra);
  }

  function updateMessageScroll() {
    const remaining = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
    const show = visible() && remaining > 4;
    jump.hidden = !show;
    scroller.classList.toggle('more-below', Boolean(show));
  }

  // Recalculate available space on every resize. Only a new turn may move the
  // reader, and only once the panel has a measurable height.
  function layout() {
    if (!visible()) return updateMessageScroll();
    const height = scroller.clientHeight;
    const answer = list.lastElementChild;
    const question = questionFor(answer);
    const length = question?.offsetHeight || 0;
    const images = question?.querySelector('.message-attachments')?.offsetHeight || 0;
    const allowance = Math.round(height / 4) + images;
    const shown = Math.min(length, allowance);
    if (answer?.classList.contains('assistant')) {
      const room = height - shown - verticalSpacing;
      answer.style.minHeight = Math.max(room, 0) + 'px';
    }
    if (needsPosition && height > 0) {
      if (question && length <= allowance) align(question);
      else align(answer, shown);
      needsPosition = false;
    }
    updateMessageScroll();
  }

  function cancelFollow() { needsPosition = false; }

  function followLatestMessage() {
    needsPosition = true;
    layout();
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(layout);
  }

  function renderAnswerNav() {
    const count = answers().length;
    previous.disabled = index <= 0;
    next.disabled = index + 1 >= count;
    $('answer-count').textContent = count ? [index + 1, count].join(' / ') : '';
    $('answer-nav').hidden = !count || !isCurrentView();
  }

  function showAnswer(answer) {
    if (!answer?.classList.contains('assistant')) return;
    ensureChatView();
    cancelFollow();
    index = answers().indexOf(answer);
    align(questionFor(answer) || answer);
    renderAnswerNav();
    updateMessageScroll();
  }

  async function navigateAnswer(delta) {
    if (!hasSession()) return;
    const target = index + delta;
    if (target < 0 || target >= answers().length) return;
    if (isCompact()) await expand();
    showAnswer(answers()[target]);
  }

  function renderTurn(session) {
    const key = session.id + ':' + session.messages.length;
    const changed = currentTurn !== key;
    if (changed) {
      currentTurn = key;
      index = answers().length - 1;
    }
    if (changed && $('chat-search').hidden) followLatestMessage();
    else layout();
    renderAnswerNav();
  }

  previous.onclick = () => navigateAnswer(-1);
  next.onclick = () => navigateAnswer(1);
  jump.onclick = () => {
    cancelFollow();
    index = answers().length - 1;
    renderAnswerNav();
    scroller.scrollTo({ behavior: 'smooth', top: scroller.scrollHeight });
  };
  scroller.addEventListener('scroll', updateMessageScroll);
  list.addEventListener('load', layout, true);
  if (typeof ResizeObserver === 'function') {
    const observer = new ResizeObserver(layout);
    for (const element of [list, scroller]) observer.observe(element);
  }

  return { followLatestMessage, updateMessageScroll, renderAnswerNav, renderTurn, cancelFollow, navigateAnswer, showAnswer };
};
