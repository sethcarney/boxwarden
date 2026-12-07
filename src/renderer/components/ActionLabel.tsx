import type { IconType } from 'react-icons';
import {
  VscCircleSlash,
  VscClose,
  VscDebugStop,
  VscEllipsis,
  VscMultipleWindows,
  VscPlay,
  VscTerminal,
  VscTerminalCmd,
  VscTrash,
  VscVscode,
} from 'react-icons/vsc';
import type { ButtonStyle } from '../view.js';

/**
 * What a card button shows: its words, or an icon standing in for them.
 *
 * The WORDS ARE ALWAYS IN THE DOM. In the icon style they are visually hidden
 * rather than removed, so the button's accessible name, and anything that
 * finds a button by its name, is identical in both styles, the preference
 * changes what is drawn and nothing about what the control is. The caller
 * puts the same words in `title`, because an icon nobody can hover for a name
 * is a guess.
 *
 * In the words style no icon is drawn at all. A glyph beside every label
 * would be decoration on the narrowest part of the card.
 *
 * The marks are codicons (CC BY 4.0), from `react-icons`, the same set, the
 * same build-time inlining and the same attribution as `EditorGlyph`. See
 * `docs/supply-chain.md`.
 */
export type ActionIcon =
  | 'open'
  | 'focus'
  | 'terminal'
  | 'quick-command'
  | 'start'
  | 'stop'
  | 'kill'
  | 'remove'
  | 'more'
  | 'close';

const ICONS: Readonly<Record<ActionIcon, IconType>> = {
  open: VscVscode,
  focus: VscMultipleWindows,
  terminal: VscTerminal,
  'quick-command': VscTerminalCmd,
  start: VscPlay,
  stop: VscDebugStop,
  kill: VscCircleSlash,
  remove: VscTrash,
  more: VscEllipsis,
  close: VscClose,
};

interface Props {
  readonly icon: ActionIcon;
  readonly text: string;
  readonly style: ButtonStyle;
}

export function ActionLabel({ icon, text, style }: Props) {
  if (style === 'words') return <>{text}</>;

  const Mark = ICONS[icon];
  return (
    <>
      <Mark className="action-icon" size={15} aria-hidden="true" />
      <span className="sr-only">{text}</span>
    </>
  );
}
