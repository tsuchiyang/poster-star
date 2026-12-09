import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {ROOT, readJson} from '../src/project.mjs';

const usage = {
  style: 'style list | style NAME | style packet poster|painting|photo_redraw NAME [--variant ID] [--styles FILE]',
  prepare: 'prepare BRIEF.json NEW_FOLDER [--route A|B|C|D] [--styles FILE] [--references FILE] [--history DIR] [--layout-ref FILE] [--finishing native-type-1|legacy]',
  handoff: 'handoff IMAGE_JOB.json',
  'record-use': 'record-use IMAGE_JOB.json RECEIPT.json HISTORY_DIR',
  'reference-needs': 'reference-needs BRIEF.json',
  'inspect-image': 'inspect-image IMAGE',
  'import-image': 'import-image IMAGE_JOB.json IMAGE NEW_FOLDER',
  methods: 'methods list | find TERM | show ID',
  plan: 'plan compile|prototype PLAN.json REQUEST.json NEW_FOLDER [--recipes FILE]',
  actions: 'actions list | find TERM | show ID | compile DOCUMENT.json REQUEST.json OUTPUT.json | verify FOLDER',
  render: 'render DOCUMENT.json REQUEST.json NEW_FOLDER',
  editable: 'editable BRIEF.json PLAN.json NEW_FOLDER [--browser PATH]',
  design: 'design list | design select NEED...',
  typography: 'typography categories | typography AUDIT.json',
  copy: 'copy list | compile BRIEF.json | check BRIEF.json TRANSCRIPTION.json',
  critique: 'critique CRITIQUE.json',
  rank: 'rank CANDIDATES.json',
  negotiate: 'negotiate DECISION.json',
  review: 'review create PLAN.json NEW_FOLDER | validate REVIEW.json MANIFEST.json | compare REVIEWS.json MANIFEST.json',
  verify: 'verify'
};

function parse(args, allowed) {
  const positions = [], options = {};
  for (let i = 0; i < args.length; i++) {
    const value = args[i];
    if (!value.startsWith('--')) { positions.push(value); continue; }
    const key = value.slice(2);
    if (!allowed.includes(key) || Object.hasOwn(options, key) || !args[i + 1] || args[i + 1].startsWith('--')) throw Error('Invalid option: ' + value);
    options[key] = args[++i];
  }
  return {positions, options};
}

function count(args, n, command) {
  if (args.length !== n) throw Error(usage[command]);
}
function child(file, args) {
  const result = spawnSync(process.execPath, [path.join(ROOT, file), ...args], {stdio:'inherit', windowsHide:true});
  if (result.error) throw result.error;
  return result.status ?? 1;
}

export async function main(argv = process.argv.slice(2)) {
  const [cmd = '--help', ...args] = argv;
  let result;
  switch (cmd) {
    case 'help': case '--help': case '-h':
      result = {name:'Poster-Star', version:readJson(path.join(ROOT, 'package.json')).version, commands:usage};
      break;
    case 'style': {
      const {loadStyles, findStyle, stylePacket} = await import('../src/styles.mjs');
      const {positions, options} = parse(args, ['styles', 'variant']);
      if (positions[0] === 'list') result = loadStyles(options.styles).map(({id, name, aliases}) => ({id,name,aliases}));
      else if (positions[0] === 'packet') result = stylePacket(positions.slice(2).join(' '), {file:options.styles, mode:positions[1], variant:options.variant});
      else result = findStyle(positions.join(' '), options.styles);
      break;
    }
    case 'prepare': {
      const {preparePoster} = await import('../src/poster-pipeline.mjs');
      const {positions, options} = parse(args, ['route','styles','references','history','layout-ref','finishing']);
      count(positions, 2, cmd);
      const file = path.resolve(positions[0]);
      let layout;
      if (options['layout-ref']) {
        const name = path.resolve(options['layout-ref']);
        layout = readJson(name);
        layout.path = path.resolve(path.dirname(name), layout.path);
      }
      const job = await preparePoster(readJson(file), {owner:path.dirname(file), out:path.resolve(positions[1]),
        route:options.route, styles:options.styles, references:options.references, history:options.history, layout_reference:layout, finishing:options.finishing});
      result = {id:job.id, route:job.route, state:job.state, prompt_sha256:job.prompt_sha256, references:job.references.length, folder:path.resolve(positions[1])};
      break;
    }
    case 'reference-needs': {
      count(args, 1, cmd);
      result = (await import('../src/references.mjs')).referenceNeeds(readJson(args[0])); break;
    }
    case 'handoff':
      count(args, 1, cmd); result = (await import('../src/references.mjs')).handoff(args[0]); break;
    case 'record-use':
      count(args, 3, cmd); result = (await import('../src/references.mjs')).recordUse(...args); break;
    case 'inspect-image':
      count(args, 1, cmd); result = (await import('./image-file.mjs')).inspectImage(args[0]); break;
    case 'import-image':
      count(args, 3, cmd); result = (await import('../src/poster-pipeline.mjs')).importPosterImage(...args); break;
    case 'methods': case 'plan': return child('scripts/lib/creative-cli.mjs', args);
    case 'actions': return child('scripts/lib/grammar-cli.mjs', args);
    case 'render': count(args, 3, cmd); return child('scripts/lib/grammar-cli.mjs', ['render', ...args]);
    case 'editable': return child('scripts/render-editable.mjs', args);
    case 'copy': return child('scripts/image-type.mjs', args);
    case 'typography': {
      count(args, 1, cmd);
      const type = await import('../src/typography.mjs');
      result = args[0] === 'categories' ? type.getTypographyTaxonomy() : type.auditTypography(readJson(args[0]), {baseDir:path.dirname(path.resolve(args[0]))});
      break;
    }
    case 'design': {
      const {loadDesignResearch, selectDesignRules} = await import('./design-research.mjs');
      if (args[0] === 'list') result = loadDesignResearch().rules;
      else if (args[0] === 'select' && args.length > 1) result = selectDesignRules({needs:args.slice(1)});
      else throw Error(usage.design);
      break;
    }
    case 'critique': case 'rank': case 'negotiate': {
      count(args, 1, cmd);
      const input = readJson(args[0]);
      const taste = await import('../src/taste.mjs');
      if (cmd === 'rank') result = taste.rankCandidates(input.candidates, {request:input.request});
      else if (cmd === 'critique') result = taste.validateCritique(input);
      else result = taste.negotiate(input);
      break;
    }
    case 'review': {
      count(args, 3, cmd);
      const [action, first, second] = args;
      if (action === 'create') result = (await import('../src/review-bundle.mjs')).createReviewBundle(path.resolve(first), path.resolve(second));
      else if (action === 'validate') result = (await import('../src/human-review.mjs')).validatePairReview(readJson(first), readJson(second));
      else if (action === 'compare') {
        const input = readJson(first);
        result = (await import('../src/human-review.mjs')).comparePairReviews(input.reviews ?? input, readJson(second), {human_profiles:input.human_profiles ?? []});
      } else throw Error(usage.review);
      break;
    }
    case 'verify': {
      count(args, 0, cmd);
      const tests = spawnSync(process.execPath, ['--test','test/*.test.mjs'], {cwd:ROOT, stdio:'inherit', windowsHide:true});
      if (tests.error) throw tests.error;
      return tests.status ?? 1;
    }
    default: throw Error('Unknown command: ' + cmd + '. Use --help.');
  }
  console.log(JSON.stringify(result, null, 2));
  return result?.valid === false || result?.passed === false || ['unknown','ambiguous'].includes(result?.status) ? 2 : 0;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try { process.exitCode = await main(); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
