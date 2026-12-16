const { prompt } = require('../prompts/registry.cjs');
const RESULT_LIMIT = 5;
const RANK_OFFSET = 20;
const MIN_LOCAL_MATCHES = 2;
const REFINEMENT_INSTRUCTIONS = prompt('system/refine-search');

async function refineQuery(query, complete) {
  try {
    const text = JSON.stringify({ question: query.slice(0, 2400) });
    const output = await complete(text, REFINEMENT_INSTRUCTIONS, AbortSignal.timeout(8000));
    if (typeof output !== 'string' || output.length > 2000) return [];
    const variants = JSON.parse(output.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/gi, ''));
    if (!Array.isArray(variants)) return [];
    const original = query.trim().toLowerCase();
    return Array.from(new Set(variants.filter(variant => typeof variant === 'string').map(variant => variant.trim())
      .filter(variant => variant && variant.length <= 180 && variant.toLowerCase() !== original))).slice(0, 3);
  } catch {
    return [];
  }
}

async function retrieveKnowledge(library, semantic, query, complete, profileId) {
  if (!query?.trim() || !library.documents.size) return [];
  const documentIds = profileId === undefined ? undefined : new Set(
    [...library.documents.values()].filter(document => document.profileId === profileId).map(document => document.id),
  );
  if (documentIds?.size === 0) return [];
  const keywords = library.rank(query, documentIds);
  const vector = semantic ? await semantic.search(query, documentIds) : [];
  const rankings = [[keywords, 1], [vector, 1]];
  if (complete && keywords.length < MIN_LOCAL_MATCHES && vector.length < MIN_LOCAL_MATCHES && query.trim().length >= 12) {
    const variants = await refineQuery(query, complete);
    for (const variant of variants) rankings.push([library.rank(variant, documentIds), 0.8 / variants.length]);
  }
  // Reciprocal rank fusion combines two rankings without comparing BM25 scores to cosine similarity.
  const scores = new Map();
  for (const [ranking, weight] of rankings) {
    for (const [index, chunk] of ranking.entries()) {
      scores.set(chunk, (scores.get(chunk) || 0) + weight / (RANK_OFFSET + index + 1));
    }
  }
  return Array.from(scores.keys()).filter(chunk => library.documents.has(chunk.documentId))
    .sort((a, b) => scores.get(b) - scores.get(a)).slice(0, RESULT_LIMIT)
    .map(({ name, number, text }) => ({ name, number, text }));
}

module.exports = { retrieveKnowledge };
