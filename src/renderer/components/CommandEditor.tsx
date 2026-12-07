import { useId } from 'react';
import { VscGlobe } from 'react-icons/vsc';
import type { TerminalCommand, TerminalCommandDraft } from '../../models/index.js';
import { commandEditorCopy, commandIconChoices, unusedPresets } from '../presenters.js';
import { useCommandDraft } from '../viewmodels/useCommandDraft.js';
import { CommandGlyph } from './CommandGlyph.js';

interface Props {
  /** Decides the wording only. Which list this edits is whatever `onChange` does with it. */
  readonly scope: 'global' | 'container';
  readonly commands: readonly TerminalCommand[];
  readonly onChange: (next: readonly TerminalCommandDraft[]) => void;
}

/**
 * A list of commands, the presets on offer, and one form to add or edit with.
 *
 * Used twice: on the Preferences screen for the global list, and in each
 * card's popover for that container's own. The two differ in a sentence of
 * copy and in where the list goes, and both of those arrive as props.
 */
export function CommandEditor({ scope, commands, onChange }: Props) {
  const formId = useId();
  const draft = useCommandDraft(commands, onChange);
  const copy = commandEditorCopy(scope, draft.editingId !== undefined);
  const presets = unusedPresets(commands);

  return (
    <div className="command-editor">
      {commands.length === 0 ? (
        <p className="command-empty">{copy.empty}</p>
      ) : (
        <ul className="command-list">
          {commands.map((command) => (
            <li key={command.id} className="command-row">
              <CommandGlyph icon={command.icon} />
              <span className="command-row-label">
                {command.label}
                {scope === 'global' && (
                  <VscGlobe className="command-scope" size={11} aria-hidden="true" />
                )}
              </span>
              <code className="command-row-text" title={command.command}>
                {command.command}
              </code>
              <button
                type="button"
                className="link"
                aria-label={`Edit ${command.label}`}
                onClick={() => {
                  draft.edit(command);
                }}
              >
                Edit
              </button>
              <button
                type="button"
                className="link"
                aria-label={`Remove ${command.label}`}
                onClick={() => {
                  draft.remove(command.id);
                }}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      {/* An offer, never a default: nothing is on a card until one of these,
          or the form below, is used. A preset already in the list is not
          offered again. */}
      {presets.length > 0 && (
        <div className="command-presets">
          <span className="command-presets-label">Add a preset</span>
          {presets.map((preset) => (
            <button
              key={preset.command}
              type="button"
              className="command-preset"
              title={`Adds a button that runs: ${preset.command}`}
              onClick={() => {
                draft.addPreset(preset);
              }}
            >
              <CommandGlyph icon={preset.icon} />
              {preset.label}
            </button>
          ))}
        </div>
      )}

      <form
        className="command-form"
        aria-label={copy.formLabel}
        onSubmit={(event) => {
          event.preventDefault();
          draft.submit();
        }}
      >
        <div className="command-icons" role="radiogroup" aria-label="Icon">
          {commandIconChoices().map((choice) => (
            <button
              key={choice.icon}
              type="button"
              role="radio"
              aria-checked={choice.icon === draft.icon}
              // "Claude icon" and not "Claude": a card's agent badge is labelled
              // with the bare name, and two things answering to it is one too many.
              aria-label={`${choice.name} icon`}
              title={choice.name}
              className={
                choice.icon === draft.icon ? 'command-icon command-icon-on' : 'command-icon'
              }
              onClick={() => {
                draft.setIcon(choice.icon);
              }}
            >
              <CommandGlyph icon={choice.icon} />
            </button>
          ))}
        </div>

        <div className="command-fields">
          <label htmlFor={`${formId}-label`}>Label</label>
          <input
            id={`${formId}-label`}
            type="text"
            spellCheck={false}
            autoComplete="off"
            value={draft.label}
            placeholder="Optional: the program's name is used"
            onChange={(event) => {
              draft.setLabel(event.target.value);
            }}
          />
          <label htmlFor={`${formId}-command`}>Command</label>
          <input
            id={`${formId}-command`}
            className="command-input"
            type="text"
            spellCheck={false}
            autoComplete="off"
            value={draft.command}
            placeholder="Runs inside the container, then leaves you in the shell"
            onChange={(event) => {
              draft.setCommand(event.target.value);
            }}
          />
        </div>

        <div className="command-form-actions">
          {draft.editingId !== undefined && (
            <button type="button" onClick={draft.cancel}>
              Cancel
            </button>
          )}
          <button type="submit" className="primary" disabled={!draft.canSubmit}>
            {copy.submit}
          </button>
        </div>
      </form>
    </div>
  );
}
