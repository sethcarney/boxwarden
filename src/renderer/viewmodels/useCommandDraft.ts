import { useCallback, useState } from 'react';
import type { CommandIconId, TerminalCommand, TerminalCommandDraft } from '../../models/index.js';
import { removeCommand, upsertCommand } from '../../models/index.js';

export interface CommandDraftViewModel {
  readonly icon: CommandIconId;
  readonly label: string;
  readonly command: string;
  /** The id of the command being edited, or undefined while adding a new one. */
  readonly editingId: string | undefined;
  /** False while there is no command text, which is the one required field. */
  readonly canSubmit: boolean;
  readonly setIcon: (icon: CommandIconId) => void;
  readonly setLabel: (label: string) => void;
  readonly setCommand: (command: string) => void;
  /** Load an existing command into the form. */
  readonly edit: (command: TerminalCommand) => void;
  /** Empty the form and stop editing. */
  readonly cancel: () => void;
  /** Add the form's command, or save it over the one being edited. */
  readonly submit: () => void;
  readonly remove: (id: string) => void;
  /** Add a ready-made command in one step, without going through the form. */
  readonly addPreset: (preset: TerminalCommandDraft) => void;
}

const BLANK = { icon: 'terminal', label: '', command: '' } as const;

/**
 * The form behind a command list: one draft, used both to add a command and to
 * edit an existing one.
 *
 * One form and not a row of inputs per command, for two reasons. A list of
 * always-live text boxes saves on every blur, so a half-typed command would be
 * on every card's button until the user came back to it. And an icon has to be
 * chosen from a grid, which is too large to repeat on each row.
 *
 * It owns no list. `commands` comes from above and `onChange` is handed the
 * WHOLE next list, which is what the main process stores; this hook only says
 * what that list should be.
 */
export function useCommandDraft(
  commands: readonly TerminalCommand[],
  onChange: (next: readonly TerminalCommandDraft[]) => void,
): CommandDraftViewModel {
  const [icon, setIcon] = useState<CommandIconId>(BLANK.icon);
  const [label, setLabel] = useState<string>(BLANK.label);
  const [command, setCommand] = useState<string>(BLANK.command);
  const [editingId, setEditingId] = useState<string | undefined>(undefined);

  const cancel = useCallback(() => {
    setIcon(BLANK.icon);
    setLabel(BLANK.label);
    setCommand(BLANK.command);
    setEditingId(undefined);
  }, []);

  const edit = useCallback((existing: TerminalCommand) => {
    setIcon(existing.icon);
    setLabel(existing.label);
    setCommand(existing.command);
    setEditingId(existing.id);
  }, []);

  const canSubmit = command.trim() !== '';

  const submit = useCallback(() => {
    if (command.trim() === '') return;
    onChange(
      upsertCommand(commands, {
        // exactOptionalPropertyTypes: a new command has no id KEY at all.
        ...(editingId === undefined ? {} : { id: editingId }),
        icon,
        label,
        command,
      }),
    );
    cancel();
  }, [commands, onChange, editingId, icon, label, command, cancel]);

  const remove = useCallback(
    (id: string) => {
      onChange(removeCommand(commands, id));
      // Removing the command that is loaded in the form would otherwise leave
      // a Save button that quietly adds it back.
      if (id === editingId) cancel();
    },
    [commands, onChange, editingId, cancel],
  );

  const addPreset = useCallback(
    (preset: TerminalCommandDraft) => {
      onChange(upsertCommand(commands, preset));
    },
    [commands, onChange],
  );

  return {
    icon,
    label,
    command,
    editingId,
    canSubmit,
    setIcon,
    setLabel,
    setCommand,
    edit,
    cancel,
    submit,
    remove,
    addPreset,
  };
}
