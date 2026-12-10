/** The editor uses the same peer navigation as other dashboard destinations. */
import PeerTabs from '../peer-tabs';
import { EXAMPLES, type Example } from './examples';

/** The active example labels the shared document panel. */
export const exampleTabId = (id: Example) => 'sdk-example-' + EXAMPLES.indexOf(id);

/** Switch among the project's four retained example drafts. */
export default function ExampleTabs({
  selected,
  select,
}: {
  /** The open document. */ selected: Example;
  /** Switch without interrupting the active run. */ select: (id: Example) => void;
}) {
  return (
    <PeerTabs
      label="SDK examples"
      items={EXAMPLES.map((id) => ({ id, label: id }))}
      selected={selected}
      select={select}
      tabId={exampleTabId}
      panelId={() => 'sdk-document'}
    />
  );
}
