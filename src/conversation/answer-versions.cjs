function selectedAnswerIndex(answer) {
  const latest = answer.answerVersions?.length ?? 0;
  return answer.state === 'working' ? latest : answer.selectedAnswerVersion ?? latest;
}

function selectedAnswer(answer) {
  return answer?.answerVersions?.[selectedAnswerIndex(answer)] ?? answer;
}

function carryAnswerVersions(previous, answer) {
  if (previous.state !== 'completed' && !previous.text?.trim()) return;
  const { answerVersions = [], selectedAnswerVersion, ...version } = previous;
  answer.answerVersions = [...answerVersions, version];
  answer.selectedAnswerVersion = selectedAnswerVersion;
}

function finishAnswer(messages, index, state, error) {
  const answer = messages[index];
  if (answer?.state !== 'working') return;
  answer.state = state;
  if (error) answer.error = error;

  if (state === 'completed') {
    delete answer.selectedAnswerVersion;
  } else if (answer.answerVersions?.length) {
    // Keep the earlier answer if the replacement never completed.
    const { answerVersions, selectedAnswerVersion } = answer;
    const restored = { ...answerVersions.at(-1) };
    if (answerVersions.length > 1) {
      restored.answerVersions = answerVersions.slice(0, -1);
      restored.selectedAnswerVersion = selectedAnswerVersion;
    }
    messages[index] = restored;
  }
  return answer;
}

module.exports = { carryAnswerVersions, finishAnswer, selectedAnswer, selectedAnswerIndex };
