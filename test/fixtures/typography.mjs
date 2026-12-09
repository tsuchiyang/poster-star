import { createHash } from 'node:crypto';
import { TYPOGRAPHY_DIMENSIONS } from '../../src/typography.mjs';

// Original one-pixel fixture; it is not a poster, font specimen or real review.
// The fabricated observations below exercise the API contract only. Never use
// their decisions as measured aesthetic evidence or as a human review.
import {encodeFixturePNG} from '../../src/pixels.mjs';
export const SYNTHETIC_PNG = encodeFixturePNG(1,1,Buffer.from([20,40,90,255]));
export const digest = value => createHash('sha256').update(value).digest('hex');

export function syntheticInput(imagePath, { brief, category = 'sans.humanist', text = 'POSTER 2026', reasonKind = 'contextual', reason = 'The explicit reading task is supported by the observed information hierarchy.', concernDimension = null } = {}) {
  const ids = ['font_shape', 'copy', ...TYPOGRAPHY_DIMENSIONS];
  return {
    schema_version: 1,
    brief: brief || { theme: 'SYNTHETIC CONTRACT ONLY', scenario: 'Short poster title', audience: 'Readers at the stated distance', languages: ['en'], style_goals: ['clear information'] },
    copy: [{ id: 'title', text, required: true, critical: true }],
    observation: {
      state: 'observed', artifact: { path: imagePath, sha256: digest(SYNTHETIC_PNG) },
      viewer: { id: 'SYNTHETIC-FIXTURE-NOT-A-REVIEWER', kind: 'model', method: 'direct_image_view', attests_direct_view: true },
      layers: [{ id: 'title-layer', copy_id: 'title', role: 'title', category_id: category,
        category_reason: { rationale: 'SYNTHETIC category observation; no real glyph classification is claimed.', evidence_ids: ['e-font_shape'] },
        handwriting_features: 'absent',
        design_reason: {
          kind: reasonKind, ...(reason ? { rationale: reason } : {}),
          ...(reasonKind === 'contextual' ? { brief_refs: ['scenario', 'audience'], evidence_ids: ['e-hierarchy'], alternative_directions: [{ direction: 'Compare a different construction for this title only.', tradeoff: 'May change visual voice; retain exact text and verify readability.' }] } : {})
        }
      }],
      visual_evidence: ids.map(aspect => ({ id: 'e-' + aspect, layer_ids: ['title-layer'], aspect, detail: 'SYNTHETIC CONTRACT observation only; no real image-derived font or text finding.', region: [0, 0, 1, 1] })),
      checks: TYPOGRAPHY_DIMENSIONS.map(dimension => ({ dimension, layer_ids: ['title-layer'], status: dimension === concernDimension ? 'concern' : 'appropriate', rationale: 'SYNTHETIC CONTRACT judgment; not a real poster rating.', evidence_ids: ['e-' + dimension], ...(dimension === concernDimension ? { severity: 'major', suggestion: 'Review the affected text locally while preserving exact factual copy.' } : {}) }))
    },
    transcription: [{ copy_id: 'title', source: 'manual_image', text, completeness: 'complete', evidence_ids: ['e-copy'], uncertain_ranges: [], damaged_ranges: [] }]
  };
}

export function syntheticFontBytes({ format = 12, fixed = true, name = 'SYNTHETIC METADATA ONLY' } = {}) {
  // Small original SFNT table fixture, without outlines. Not an installable face.
  const n = Buffer.from(name, 'utf16le').swap16(), names = Buffer.alloc(18 + n.length);
  names.writeUInt16BE(1, 2); names.writeUInt16BE(18, 4);
  names.writeUInt16BE(3, 6); names.writeUInt16BE(1, 8); names.writeUInt16BE(0x409, 10); names.writeUInt16BE(1, 12); names.writeUInt16BE(n.length, 14); n.copy(names, 18);
  const os2 = Buffer.alloc(78); os2.writeUInt16BE(400, 4); os2.writeUInt16BE(5, 6);
  const post = Buffer.alloc(32); post.writeUInt32BE(0x00030000); post.writeUInt32BE(fixed ? 1 : 0, 12);
  let sub;
  if (format === 12) {
    const points = [65, 0x4e2d, 0x20000]; sub = Buffer.alloc(16 + points.length * 12);
    sub.writeUInt16BE(12); sub.writeUInt32BE(sub.length, 4); sub.writeUInt32BE(points.length, 12);
    points.forEach((cp, i) => { const p = 16 + i * 12; sub.writeUInt32BE(cp, p); sub.writeUInt32BE(cp, p + 4); sub.writeUInt32BE(i + 1, p + 8); });
  } else if (format === 4) {
    sub = Buffer.alloc(32); sub.writeUInt16BE(4); sub.writeUInt16BE(32, 2); sub.writeUInt16BE(4, 6);
    sub.writeUInt16BE(65, 14); sub.writeUInt16BE(0xffff, 16); sub.writeUInt16BE(65, 20); sub.writeUInt16BE(0xffff, 22); sub.writeInt16BE(-64, 24); sub.writeInt16BE(1, 26);
  } else { sub = Buffer.alloc(16); sub.writeUInt16BE(format); }
  const cmap = Buffer.alloc(12 + sub.length); cmap.writeUInt16BE(1, 2); cmap.writeUInt16BE(0, 4); cmap.writeUInt16BE(4, 6); cmap.writeUInt32BE(12, 8); sub.copy(cmap, 12);
  const entries = [['OS/2', os2], ['cmap', cmap], ['name', names], ['post', post]];
  let length = 12 + entries.length * 16;
  for (const [, data] of entries) length += Math.ceil(data.length / 4) * 4;
  const bytes = Buffer.alloc(length); bytes.writeUInt32BE(0x00010000); bytes.writeUInt16BE(entries.length, 4);
  let offset = 12 + entries.length * 16;
  entries.forEach(([tag, data], i) => { const p = 12 + i * 16; bytes.write(tag, p, 'ascii'); bytes.writeUInt32BE(offset, p + 8); bytes.writeUInt32BE(data.length, p + 12); data.copy(bytes, offset); offset += Math.ceil(data.length / 4) * 4; });
  return bytes;
}

export function syntheticCollectionBytes() {
  const font = syntheticFontBytes(), result = Buffer.alloc(16 + font.length);
  result.write('ttcf', 0, 'ascii'); result.writeUInt32BE(0x00010000, 4); result.writeUInt32BE(1, 8); result.writeUInt32BE(16, 12); font.copy(result, 16);
  for (let i = 0; i < font.readUInt16BE(4); i++) { const p = 16 + 12 + i * 16 + 8; result.writeUInt32BE(result.readUInt32BE(p) + 16, p); }
  return result;
}
