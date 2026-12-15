import type { IconType } from 'react-icons';
import { SiClaude, SiGithubcopilot, SiGooglegemini } from 'react-icons/si';
import {
  VscBeaker,
  VscBook,
  VscBug,
  VscDatabase,
  VscFlame,
  VscGear,
  VscGlobe,
  VscPackage,
  VscPlay,
  VscRocket,
  VscServer,
  VscTerminal,
  VscTools,
} from 'react-icons/vsc';
import type { CommandIconId } from '../../models/index.js';

/**
 * The mark for each command icon: a table, id to component, the same shape as
 * `EditorGlyph` and `ActionLabel`.
 *
 * `Record<CommandIconId, …>` and not a `switch` with a default, so adding an
 * id to `COMMAND_ICONS` without a mark here is a compile error rather than a
 * button with nothing on it.
 *
 * The generic marks are codicons (CC BY 4.0) and the three products' are
 * Simple Icons (CC0); the attribution for both sets is in
 * docs/supply-chain.md.
 */
const GLYPHS: Readonly<Record<CommandIconId, IconType>> = {
  terminal: VscTerminal,
  claude: SiClaude,
  copilot: SiGithubcopilot,
  gemini: SiGooglegemini,
  play: VscPlay,
  rocket: VscRocket,
  beaker: VscBeaker,
  bug: VscBug,
  database: VscDatabase,
  server: VscServer,
  globe: VscGlobe,
  package: VscPackage,
  tools: VscTools,
  flame: VscFlame,
  book: VscBook,
  gear: VscGear,
};

export function CommandGlyph({ icon }: { readonly icon: CommandIconId }) {
  const Mark = GLYPHS[icon];
  return <Mark className={`command-glyph command-glyph-${icon}`} size={14} aria-hidden="true" />;
}
