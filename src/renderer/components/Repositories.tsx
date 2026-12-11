import { VscGlobe } from 'react-icons/vsc';
import type { GitRepository, GitStatus, TerminalCommand } from '../../models/index.js';
import { hostPathLabel } from '../format.js';
import {
  branchChip,
  repositoryCommandButtons,
  repositoryTerminalBlockedReason,
} from '../presenters.js';
import { useDisclosure } from '../viewmodels/useDisclosure.js';
import { CommandGlyph } from './CommandGlyph.js';

/**
 * Git checkouts with no dev container, and the host-side subset of a card.
 *
 * Open, Terminal and the global commands, all of which act on THIS MACHINE.
 * That difference from every other list in the app is the thing a row has to
 * say, so each one carries a tag naming what it is, and every tooltip that
 * runs something says where.
 *
 * A View: it binds and computes nothing. Which repositories exist, the summary
 * sentence and every button's title arrive derived.
 */

const COLLAPSED_LIMIT = 12;

interface Props {
  readonly repositories: readonly GitRepository[];
  readonly summary: string;
  readonly truncated: boolean;
  readonly editorName: string;
  readonly editorAvailable: boolean;
  readonly terminalName: string | undefined;
  readonly terminalAvailable: boolean;
  readonly globalCommands: readonly TerminalCommand[];
  readonly gitFor: (id: GitRepository['id']) => GitStatus | undefined;
  readonly onOpen: (repository: GitRepository) => void;
  readonly onOpenTerminal: (repository: GitRepository, commandId?: string) => void;
}

export function Repositories({
  repositories,
  summary,
  truncated,
  editorName,
  editorAvailable,
  terminalName,
  terminalAvailable,
  globalCommands,
  gitFor,
  onOpen,
  onOpenTerminal,
}: Props) {
  const list = useDisclosure();
  const { visible, hidden } = list.reveal(repositories, COLLAPSED_LIMIT);
  const terminalBlocked = repositoryTerminalBlockedReason(terminalAvailable, terminalName);
  const commands = repositoryCommandButtons(globalCommands, terminalBlocked);

  return (
    <section className="panel projects" aria-label="Git repositories without a dev container">
      <p className="lede">{summary}</p>

      {truncated && (
        <p className="note">
          The scan stopped early, so this list may be short. Narrow it on the Not built yet screen
          by adding the folder your repositories are actually in.
        </p>
      )}

      {visible.length > 0 && (
        <ul className="project-list">
          {visible.map((repository) => {
            const branch = branchChip(gitFor(repository.id));
            return (
              <li key={repository.id} className="project repository">
                <div className="project-title">
                  <h3>{repository.name}</h3>
                  <span
                    className="tag tag-repository"
                    title="A git repository with no dev container. Everything here opens and runs on this machine."
                  >
                    Git repo
                  </span>
                  {branch !== undefined && (
                    <span
                      className={`branch-chip branch-chip-${branch.tone} repository-branch`}
                      title={branch.title}
                      aria-label={branch.label}
                    >
                      <span className="branch-chip-icon" aria-hidden="true">
                        ⎇
                      </span>
                      <span className="branch-chip-name">{branch.text}</span>
                    </span>
                  )}
                </div>

                <p className="project-path" title={hostPathLabel(repository.folder)}>
                  {hostPathLabel(repository.folder)}
                </p>

                <div className="project-actions repository-actions">
                  {commands.map((command) => (
                    <button
                      key={command.id}
                      type="button"
                      className="command command-is-global"
                      disabled={terminalBlocked !== undefined}
                      title={command.title}
                      onClick={() => {
                        onOpenTerminal(repository, command.id);
                      }}
                    >
                      <CommandGlyph icon={command.icon} />
                      <span className="command-label">{command.label}</span>
                      <VscGlobe className="command-scope" size={11} aria-hidden="true" />
                    </button>
                  ))}
                  <button
                    type="button"
                    className="primary"
                    disabled={!editorAvailable}
                    title={
                      editorAvailable
                        ? `Opens the folder in ${editorName}, on this machine.`
                        : `${editorName} was not found on this machine.`
                    }
                    onClick={() => {
                      onOpen(repository);
                    }}
                  >
                    Open in {editorName}
                  </button>
                  <button
                    type="button"
                    disabled={terminalBlocked !== undefined}
                    title={
                      terminalBlocked ??
                      `Opens ${terminalName ?? 'a terminal'} in this folder, on this machine.`
                    }
                    onClick={() => {
                      onOpenTerminal(repository);
                    }}
                  >
                    Terminal
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {hidden > 0 && (
        <button type="button" className="link" onClick={list.expand}>
          Show {hidden} more
        </button>
      )}
    </section>
  );
}
