/** Let a complete source file stay selectable while limiting changes to its task body. */
import { EditorState } from '@codemirror/state';
import { Decoration, EditorView } from '@codemirror/view';

/** Lengths of the immutable opening and closing text. */
export interface EditableRange {
  /** First editable character in the document. */ from: number;
  /** Number of protected characters at the end. */ tail: number;
}

/** Mark editable lines with a visible rule that follows line breaks and undo. */
function markers(state: EditorState, range: EditableRange) {
  const first = state.doc.lineAt(range.from).number;
  const last = state.doc.lineAt(state.doc.length - range.tail).number;
  const mark = Decoration.line({ class: 'cm-task-line' });
  return Decoration.set(Array.from({ length: last - first + 1 }, (_, i) => mark.range(state.doc.line(first + i).from)));
}

/** Reject an entire edit if any replacement touches protected code. */
function protect(range: EditableRange) {
  return EditorState.transactionFilter.of((tr) => {
    let allowed = true;
    tr.changes.iterChangedRanges((from, to) => {
      if (from < range.from || to > tr.startState.doc.length - range.tail) allowed = false;
    });
    return allowed ? tr : [];
  });
}

/** Protect setup and cleanup while highlighting the editable lines. */
export function editableRange(range?: EditableRange) {
  if (!range) return [];
  return [protect(range), EditorView.decorations.compute(['doc'], (state) => markers(state, range))];
}
