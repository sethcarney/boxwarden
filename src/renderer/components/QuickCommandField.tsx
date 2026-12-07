import { useId } from 'react';
import { useStartupCommandDraft } from '../viewmodels/useStartupCommandDraft.js';

interface Props {
  readonly value: string;
  readonly onCommit: (command: string) => void;
}

/**
 * The Preferences field for the quick command.
 *
 * It borrows the startup command's draft hook because the editing rules are
 * the same ones: nothing is stored until the field is left, Enter leaves it,
 * and Escape puts back what was there. A command saved a keystroke at a time
 * would relabel the button on every card as it was typed.
 */
export function QuickCommandField({ value, onCommit }: Props) {
  const fieldId = useId();
  const { draft, onFocus, onChange, onBlur, abandon } = useStartupCommandDraft(value, onCommit);

  return (
    <label className="quick-command-field" htmlFor={fieldId}>
      <span className="sr-only">Quick command</span>
      <input
        id={fieldId}
        className="quick-command-input"
        type="text"
        spellCheck={false}
        autoComplete="off"
        value={draft}
        placeholder="claude"
        title="Runs inside the container, after its startup command, when the quick-command button is clicked."
        onFocus={onFocus}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        onBlur={onBlur}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
          if (event.key === 'Escape') {
            abandon();
            event.currentTarget.blur();
          }
        }}
      />
    </label>
  );
}
