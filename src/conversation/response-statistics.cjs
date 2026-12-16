const { selectedAnswer } = require('./answer-versions.cjs');

function summary(values) {
  values.sort((a,b) => a - b);
  const mid = Math.floor(values.length / 2);
  const median = values.length % 2 ? values[mid] : Math.round((values[mid - 1] + values[mid]) / 2);
  const p95 = values[Math.ceil(values.length * 0.95) - 1];
  return {median, p95};
}

// Keep manual requests separate so a user's pause does not affect hands-free latency.
function responseStatistics(sessions) {
  const groups = new Map();
  for (const session of sessions) {
    for (const message of session.messages) {
      const answer = selectedAnswer(message);
      if (answer.role !== 'assistant' || answer.state !== 'completed' || answer.live) continue;
      const timing = answer.responseTiming;
      if (!Number.isFinite(timing?.firstPaintMs) || !Number.isFinite(timing.fullPaintMs)) continue;
      const automatic = answer.kind === 'auto-reply';
      const offset = automatic ? timing.speechTotalMs - timing.totalMs : 0;
      if (!Number.isFinite(offset) || offset + timing.firstPaintMs < 0 || timing.firstPaintMs > timing.fullPaintMs) continue;
      const {provider, model} = answer;
      const key = JSON.stringify([provider, model, automatic]);
      if (!groups.has(key)) groups.set(key, {provider, model, automatic, first:[], full:[]});
      const group = groups.get(key);
      group.first.push(offset + timing.firstPaintMs);
      group.full.push(offset + timing.fullPaintMs);
    }
  }
  return Array.from(groups.values(), ({first,full,...info}) => ({
    ...info, count:first.length, first:summary(first), full:summary(full),
  }));
}

module.exports = { responseStatistics };
