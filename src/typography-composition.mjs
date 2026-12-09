import { readJson } from './project.mjs';

const grammar = readJson(new URL('../references/typography/composition-grammar.json', import.meta.url));
const styleProfiles = new Map(grammar.style_guidance.flatMap(profile =>
  profile.style_ids.map(id => [id, profile])
));
const separateTypographyModes = new Set(['overlay', 'information_board']);

export const TEXT_CORRECTION_PRESERVE = Object.freeze([
  'position', 'scale', 'orientation', 'visual_character', 'spacing', 'hierarchy',
  'depth', 'occlusion', 'perspective', 'relationship_with_imagery'
]);

export const TEXT_CORRECTION_GUIDANCE =
  'Correct the affected glyphs in their original setting. Preserve position, scale, orientation, visual character, spacing, hierarchy, depth, occlusion, perspective and the relationship with imagery. Use deterministic correction only when the existing setting can be retained. Recheck the actual result against approved copy and the original visual relation. A new text location requires explicit art direction.';

export function checkTypographyPlanSource(brief) {
  const plan = brief.typography_relationship_plan;
  if (plan?.basis !== 'observed_source') return;
  const { asset_id, sha256 } = plan.source;
  const matches = (brief.assets ?? []).some(asset =>
    asset?.id === asset_id && asset.sha256 === sha256 && asset.observed === true
  );
  if (!matches) throw Error('Typography Relationship Plan source must match a viewed brief asset and its SHA-256');
}

export function prepareTypographyComposition(brief, {route, styleIds = []} = {}) {
  if (!brief.copy.length || route === 'B' || separateTypographyModes.has(brief.typography?.mode)) return null;

  const profile = [...styleIds, brief.style_id].map(id => styleProfiles.get(id)).find(Boolean);
  const hasSource = (brief.assets ?? []).some(asset => ['subject', 'edit_target'].includes(asset?.role));
  const plan = structuredClone(brief.typography_relationship_plan ?? {
    schema_version: 1,
    basis: 'design_intent',
    subject_structure: hasSource
      ? 'Read the attached subject for an existing contour, axis, plane, opening or weight that can organize the headline.'
      : 'Develop the subject and main lettering together around a shared edge, axis, plane or visual weight.',
    opportunity: profile?.opportunity ??
      'Set the actual headline in a legible relationship to a dominant structure, using the selected style and the subject geometry.',
    relationships: profile?.relationships ?? ['ALIGN'],
    preserve: [
      'Exact approved copy, protected glyphs and reading order.',
      'Recognizable subject and its required visual anchors.'
    ]
  });
  const source = plan.basis === 'observed_source' ? 'observed source ' + plan.source.asset_id : 'design intent';
  const relationship = plan.relationships.map(id => id + ' — ' + grammar.relationships[id]).join('\n');
  return {
    plan,
    prompt: [
      'Typography is part of the composition. Treat the approved main lettering as a visual object. Image creates the imagery, glyph design and their spatial relationship together in this call and decides the final composition.',
      'Typography Relationship Plan (' + source + ')',
      'Subject structure — ' + plan.subject_structure,
      'Typography opportunity — ' + plan.opportunity,
      'Relationship — ' + relationship,
      'Preserve — ' + plan.preserve.join(' '),
      profile?.guidance,
      'Express the main relationship in the selected Style DNA and actual reference roles. Use the relationship that works with the visible subject and approved copy. For a design-intent plan, verify the cue while composing and adapt it when the image calls for a different relationship.',
      'Removing the primary lettering should change a meaningful edge, depth cue, weight or rhythm. Keep the title readable and supporting information clear. Give overlaps a coherent front-to-back order and use the subject structure to place type.'
    ].filter(Boolean).join('\n')
  };
}
