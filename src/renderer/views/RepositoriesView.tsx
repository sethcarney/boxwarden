import { Repositories } from '../components/Repositories.js';
import type { AppViewModel } from '../viewmodels/index.js';

interface Props {
  readonly vm: AppViewModel;
}

/**
 * The "Repositories" screen: git checkouts that have no dev container.
 *
 * A screen of its own, and one that only exists once the user has turned plain
 * repositories on in Preferences. They are kept out of the container list on
 * purpose: what a row here does happens on this machine, and a list that mixed
 * the two would make "where will this run?" a thing to check per row.
 */
export function RepositoriesView({ vm }: Props) {
  const { projects, editors, terminals, git } = vm;

  return (
    <Repositories
      repositories={projects.repositories}
      summary={projects.repositoriesSummary}
      truncated={projects.truncated}
      editorName={editors.editorName}
      editorAvailable={editors.editorAvailable}
      terminalName={terminals.terminalName}
      terminalAvailable={terminals.terminalAvailable}
      globalCommands={terminals.globalCommands}
      gitFor={git.statusFor}
      onOpen={projects.openRepository}
      onOpenTerminal={projects.openRepositoryTerminal}
    />
  );
}
