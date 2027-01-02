export { parseLocator, formatLocator, LocatorSyntaxError, type Locator, type Step, type TextMatch } from './locator.js';
export { Resolver, type ResolveOptions } from './resolve.js';
export { generateCandidates } from './generate.js';
export { MUTATIONS, type Mutation, type MutationContext } from './mutations.js';
export { parseRules, RuleError, RULE_ACTIONS, WRAP_TAGS, type RuleAction } from './rules.js';
export { createRng, type Rng } from './rng.js';
export { openPage, pageHtml, frameDocument } from './tree.js';
export { exportSnippets, type Snippets } from './snippets.js';
export type { Recommendation } from './recommend.js';
export {
  shakedown, shakedownSteps, replayTrial, check, DEFAULT_RUNS, DEFAULT_SEED, MAX_RUNS,
  type Hit, type LocatorReport, type Outcome, type Report, type ShakedownOptions, type Tally, type Trial,
} from './shakedown.js';
