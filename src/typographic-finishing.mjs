import {loadDesignResearch,selectDesignRules} from '../scripts/design-research.mjs';
import {typeKnowledgePrompt} from '../scripts/image-type.mjs';
import {prepareTypographyComposition,TEXT_CORRECTION_PRESERVE,TEXT_CORRECTION_GUIDANCE} from './typography-composition.mjs';

// Prompt preparation and review tasks only; this module never sees or scores pixels.
export const FINISHING_MODES = ['native-type-1', 'legacy'];

export function prepareTypographicFinishing(brief, {mode = 'native-type-1', route, styleIds} = {}) {
  if (!FINISHING_MODES.includes(mode)) throw Error('Unknown finishing mode');
  if (!brief || !Array.isArray(brief.copy)) throw Error('Approved copy list required');
  const active = mode !== 'legacy' && brief.copy.length > 0;
  const composition = active ? prepareTypographyComposition(brief, {route, styleIds}) : null;
  const layers = brief.copy.map(c => ({
    id: c.id,
    approved_text: c.text,
    declared_level: c.level ?? null,
    critical: c.critical === true,
    approved_lines: c.lines ? [...c.lines] : null,
    line_joiner: c.lines ? (c.line_joiner ?? '') : null,
    scripts: {
      han: /\p{Script=Han}/u.test(c.text),
      latin: /\p{Script=Latin}/u.test(c.text),
      numerals: /\p{Number}/u.test(c.text)
    }
  }));
  let selectedGuidance = [];
  let hasBilingualRule = false;
  if (active) {
    const type = brief.image_text;
    const techniques = type?.techniques ?? [];
    const needs = type?.design_goals ?? [];
    const mixedScripts = layers.some(c => c.scripts.han) && layers.some(c => c.scripts.latin);
    const ruleIds = type?.design_rules ?? undefined;
    if (ruleIds !== undefined || mixedScripts || techniques.length || needs.length) {
      const limit = 3;
      const research = loadDesignResearch();
      const {rules} = selectDesignRules({techniques, needs, ruleIds, limit}, research);
      const bilingual = mixedScripts && ruleIds === undefined
        ? research.rules.find(rule => rule.id === 'bilingual-optics')
        : undefined;
      const selected = bilingual && !rules.includes(bilingual) ? [bilingual, ...rules].slice(0, limit) : rules;
      selectedGuidance = typeKnowledgePrompt(techniques, {rules:selected});
      hasBilingualRule = selected.some(rule => rule.id === 'bilingual-optics');
    }
  }
  const handwriting = hasBilingualRule ? '' : ' Expressive or handwritten lettering remains welcome when it serves this particular brief and stays readable.';
  return {
    version: 'native-type-1', mode, applicable: active,
    composition_owner: 'image', copy_layers: layers,
    ...(composition ? {relationship_plan:composition.plan} : {}),
    prompt: active ? [
      composition?.prompt ?? 'Resolve glyphs and spacing within the explicitly requested layout, respecting all task-specified type choices and line breaks.',
      'Design the actual approved characters as coherent word shapes. Keep stroke endings, counters and component density consistent; optically balance gaps between dense and open glyphs. Fit the text by adjusting its setting and surrounding space, rather than stretching individual characters into a banner.' + handwriting,
      ...selectedGuidance,
      'Make supporting text quieter through setting and placement while retaining legibility. When scripts mix, balance their apparent weight, height and baseline.',
      'Establish an attention hierarchy with a locally calm area at the crucial text-image junction. Dense or decorative work may stay dense: reduce competing accents where they weaken the hierarchy, rather than imposing a blank-space percentage or stripping the whole image. Do not add objects or ornaments just to fill gaps.',
      'Finish the chosen visual language across the whole image: intentional edges, resolved overlaps, consistent material or mark-making and deliberate type spacing. Flat forms, collage and rough ink can be finished choices. Unresolved placeholders, generic layout slabs and repeated decorative badges are not a substitute for a resolved design. Preserve any framing or geometric forms explicitly required by the brief.'
    ].join('\n') : '',
    review_required: active ? {
      state: 'not_viewed', assessment: 'unknown',
      evidence: 'Use the actual output image and its hash; this is a task list, not a visual result.',
      axes: [
        {id:'glyph_setting', inspect:'Actual approved glyphs, optical gaps, counters, line breaks and mixed-script balance; do not infer a font family from appearance alone.'},
        {id:'text_image_relation', inspect:composition
          ? 'Use VIS on the actual image to inspect only the typography–image relationship. Locate a shared edge, plane, weight, overlap or rhythm. Check material focal competition, lost essential strokes, incompatible perspective, floating type and unused source structure. Report up to three evidenced material issues with a local change and what to preserve, or PASS when the relationship works. Review exact copy separately.'
          : 'Check that the actual text works with the explicitly requested layout and remains legible.'},
        {id:'attention_and_quiet', inspect:'Describe the focal sequence and where the eye can pause. Judge local competition, not element count or an empty-area quota.'},
        {id:'completion', inspect:'Distinguish intentional flatness/roughness/negative space from unresolved placeholders, inconsistent overlaps or unconsidered type setting.'}
      ],
      copy_by_id: layers.map(c => ({id:c.id, approved_text:c.approved_text, transcription:null, correctness:'unknown'})),
      text_correction: {preserve:[...TEXT_CORRECTION_PRESERVE], guidance:TEXT_CORRECTION_GUIDANCE},
      repair_policy: 'Retain successful relationships. Choose a bounded local type/spacing/density repair from observed evidence; recompose only for a demonstrated global failure. A preference concern alone does not trigger regeneration.'
    } : null
  };
}
