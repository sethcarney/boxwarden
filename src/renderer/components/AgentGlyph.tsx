import { SiGithubcopilot, SiGooglegemini } from 'react-icons/si';
import type { AgentId } from '../../models/index.js';
import { ClaudeGlyph } from './ClaudeGlyph.js';

/**
 * The mark for whichever agent a badge is about.
 *
 * Simple Icons only, like `ClaudeGlyph`: they track each product's official
 * asset and are CC0, so they add no attribution duty to the ones recorded in
 * `docs/supply-chain.md`. That is also why Codex has none. Simple Icons carries
 * no OpenAI mark, the other packs that do come with licences of their own, and
 * a word is a perfectly good badge. `UNMARKED_AGENTS` in presenters.ts is the
 * other half of that decision; the two must agree.
 *
 * No mark either for `undefined`, the "could not tell" badge, which is about
 * no agent in particular.
 */
export function AgentGlyph({ agent }: { readonly agent: AgentId | undefined }) {
  switch (agent) {
    case 'claude':
      return <ClaudeGlyph />;
    case 'copilot':
      return <SiGithubcopilot className="editor-glyph" size={13} aria-hidden="true" />;
    case 'gemini':
      return <SiGooglegemini className="editor-glyph" size={13} aria-hidden="true" />;
    case 'codex':
    case undefined:
      return null;
  }
}
