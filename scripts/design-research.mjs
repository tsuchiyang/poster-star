import {readJson} from '../src/project.mjs';

export function loadDesignResearch() {
  return readJson(new URL('../references/design-rules.json', import.meta.url));
}

export function selectDesignRules({techniques = [], needs = [], ruleIds, limit = 3} = {}, data = loadDesignResearch()) {
  for (const words of [techniques, needs, ...(ruleIds === undefined ? [] : [ruleIds])]) {
    if (!Array.isArray(words) || words.some(word => typeof word !== 'string' || !word.trim())) throw Error('Expected nonempty search terms.');
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 8) throw Error('Use a limit between 1 and 8.');
  if (ruleIds !== undefined) {
    if (new Set(ruleIds).size !== ruleIds.length) throw Error('Duplicate design rule.');
    return {selection:'explicit', rules:ruleIds.map(id => {
      const rule = data.rules.find(item => item.id === id);
      if (!rule) throw Error('Unknown design rule: ' + id);
      return rule;
    })};
  }
  const normalize = value => value.normalize('NFKC').toLowerCase().trim();
  const terms = needs.map(normalize);
  const scored = data.rules.map(rule => ({rule, score:rule.needs.filter(need =>
    terms.some(term => normalize(need).includes(term) || term.includes(normalize(need)))).length * 2 +
    rule.technique_ids.filter(id => techniques.includes(id)).length}));
  return {selection:'matched', rules:scored.filter(item => item.score).sort((a, b) => b.score - a.score).slice(0, limit).map(item => item.rule)};
}
