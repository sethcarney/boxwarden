import { UnbuiltProjects } from '../components/UnbuiltProjects.js';
import type { AppViewModel } from '../viewmodels/index.js';

interface Props {
  readonly vm: AppViewModel;
}

/**
 * The "Not built yet" screen: dev container projects on disk that no container
 * claims.
 *
 * It was a panel at the foot of the container list, below however many cards
 * there were, which put the answer to "nothing is listed, now what?" exactly
 * where a new user would not scroll. A screen of its own, with its count in
 * the navigation, is findable from an empty list and out of the way of a full
 * one.
 */
export function ProjectsView({ vm }: Props) {
  const { projects, editors, discovery, now } = vm;

  return (
    <>
      {projects.idle && (
        <p className="empty">No scan has run yet. Use Refresh to look for projects.</p>
      )}
      <UnbuiltProjects
        projects={projects}
        editorName={editors.editorName}
        editorAvailable={editors.editorAvailable}
        buildGate={discovery.buildGate}
        now={now}
      />
    </>
  );
}
