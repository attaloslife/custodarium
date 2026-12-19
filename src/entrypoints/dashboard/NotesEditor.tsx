import { useEffect, useRef, useState } from 'preact/hooks';
import type { CustodariumDatabase, NoteRecord } from '../../database';
import { createNote, deleteNote, updateNote } from '../../database';
import { sanitizeNoteHtml } from '../../dashboard/sanitize';

interface NotesEditorProps {
  db: CustodariumDatabase;
  productId: string;
  note: NoteRecord | undefined;
  onChanged: () => Promise<void> | void;
}

const INLINE_FORMAT_BUTTONS: Array<{ label: string; command: string; short: string }> = [
  { label: 'Bold', command: 'bold', short: 'B' },
  { label: 'Italic', command: 'italic', short: 'I' },
  { label: 'Underline', command: 'underline', short: 'U' },
  { label: 'Strikethrough', command: 'strikeThrough', short: 'S' },
];

export function NotesEditor({ db, productId, note, onChanged }: NotesEditorProps) {
  const editorRef = useRef<HTMLDivElement>(null);
  const [previewHtml, setPreviewHtml] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const sanitized = sanitizeNoteHtml(note?.content ?? '');
    setPreviewHtml(sanitized);
    if (editorRef.current) {
      editorRef.current.innerHTML = sanitized;
    }
    setStatus('');
  }, [note?.id, note?.updatedAt, productId]);

  function runCommand(command: string, value?: string): void {
    editorRef.current?.focus();
    document.execCommand(command, false, value);
  }

  function addLink(): void {
    const raw = window.prompt('Link URL (https://, mailto: or tel:)');
    if (!raw) return;
    const href = raw.trim();
    if (!/^(https?:|mailto:|tel:)/i.test(href)) {
      setStatus('Only http(s), mailto and tel links are allowed.');
      return;
    }
    runCommand('createLink', href);
  }

  async function handleSave(): Promise<void> {
    if (busy) return;
    setBusy(true);
    setStatus('');
    try {
      const sanitized = sanitizeNoteHtml(editorRef.current?.innerHTML ?? '');
      if (editorRef.current) editorRef.current.innerHTML = sanitized;
      if (note) {
        await updateNote(db, note.id, { content: sanitized, format: 'html' });
      } else {
        await createNote(db, { productId, content: sanitized, format: 'html' });
      }
      setPreviewHtml(sanitized);
      await onChanged();
      setStatus('Note saved locally.');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not save note.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(): Promise<void> {
    if (!note || busy) return;
    if (!window.confirm('Delete this note? This cannot be undone.')) return;
    setBusy(true);
    try {
      await deleteNote(db, note.id);
      if (editorRef.current) editorRef.current.innerHTML = '';
      setPreviewHtml('');
      await onChanged();
      setStatus('Note deleted.');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not delete note.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="notes-editor">
      <div class="notes-toolbar" role="toolbar" aria-label="Note formatting">
        {INLINE_FORMAT_BUTTONS.map(({ label, command, short }) => (
          <button
            key={command}
            type="button"
            class="notes-toolbar__button"
            aria-label={label}
            title={label}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => runCommand(command)}
          >
            {short}
          </button>
        ))}
        <button
          type="button"
          class="notes-toolbar__button"
          aria-label="Heading"
          title="Heading"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => runCommand('formatBlock', 'h3')}
        >
          H
        </button>
        <button
          type="button"
          class="notes-toolbar__button"
          aria-label="Bulleted list"
          title="Bulleted list"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => runCommand('insertUnorderedList')}
        >
          • List
        </button>
        <button
          type="button"
          class="notes-toolbar__button"
          aria-label="Numbered list"
          title="Numbered list"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => runCommand('insertOrderedList')}
        >
          1. List
        </button>
        <button
          type="button"
          class="notes-toolbar__button"
          aria-label="Add link"
          title="Add link"
          onMouseDown={(event) => event.preventDefault()}
          onClick={addLink}
        >
          Link
        </button>
      </div>

      <label class="notes-editor__label" for="note-editor">
        Personal note (rich text, sanitised before saving)
      </label>
      <div
        id="note-editor"
        ref={editorRef}
        class="notes-editor__area"
        contentEditable
        role="textbox"
        aria-multiline="true"
        aria-label="Personal note"
        onPaste={(event) => {
          event.preventDefault();
          const text = event.clipboardData?.getData('text/plain') ?? '';
          document.execCommand('insertText', false, text);
        }}
      />

      <div class="notes-editor__actions">
        <button
          type="button"
          class="capture__primary"
          disabled={busy}
          onClick={() => void handleSave()}
        >
          {busy ? 'Saving…' : 'Save note'}
        </button>
        {note ? (
          <button
            type="button"
            class="capture__secondary"
            disabled={busy}
            onClick={() => void handleDelete()}
          >
            Delete note
          </button>
        ) : null}
        {status ? (
          <span class="muted" role="status">
            {status}
          </span>
        ) : null}
      </div>

      {previewHtml ? (
        <section class="notes-preview" aria-label="Saved note preview">
          <p class="muted notes-preview__heading">Saved note preview</p>
          <div class="notes-preview__content" dangerouslySetInnerHTML={{ __html: previewHtml }} />
        </section>
      ) : null}
    </div>
  );
}
