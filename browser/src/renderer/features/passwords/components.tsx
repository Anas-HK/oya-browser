/** Personal login settings and the account picker share one masked, local-only editor. */
import { useEffect, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import type { LoginFailure, LoginLabel } from '../../../shared/personal-logins.ts';
import { useViewModel } from '../../hooks/index.ts';
import { Button, Dialog, IconButton, StatusLine } from '../../ui/index.ts';
import type { PasswordViewModel } from './view-model.ts';
import './passwords.css';

/** The browser only returns known failure codes. */
const MESSAGES: Record<LoginFailure, string> = {
  reload: 'Reload this page in Human Mode before filling a password. Automation had access to it.',
  locked: 'Unlock your system keychain and try again.',
  storage: 'Oya couldn’t open or save your encrypted logins. Your existing file is unchanged.',
  stale: 'This list expired. Reopen it to continue.',
  unavailable: 'Use a personal profile in Human Mode with recording stopped and automation disconnected.',
  invalid: 'Enter an HTTPS website, username and password.',
  duplicate: 'This username is already saved for this website. Edit the existing login.',
  target: 'Open a secure HTTPS sign-in page with one visible password field.',
  limit: 'This vault is full. Remove a login to add another.',
};

/** The settings panel and toolbar act on the same window's short-lived view. */
interface Props {
  /** One per desktop window. */
  vm: PasswordViewModel;
}

/** Read only at submit time and remove the secret from the DOM immediately. */
function submit(event: FormEvent<HTMLFormElement>, vm: PasswordViewModel) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  const value = (key: string) => String(data.get(key) ?? '');
  vm.save({ id: vm.state.id, origin: value('origin'), username: value('username'), password: value('password') });
  (form.elements.namedItem('password') as HTMLInputElement).value = '';
}

/** Masked input is uncontrolled and never receives a saved password. */
function Editor({ vm }: Props) {
  const { list, id, busy, reenter } = useViewModel(vm);
  const row = list?.rows.find((entry) => entry.id === id);
  const origin = row?.origin || list?.origin;
  return (
    <form className="login-editor" autoComplete="off" onSubmit={(event) => submit(event, vm)}>
      <label>
        Website
        <input
          type="url"
          name="origin"
          required
          defaultValue={origin}
          readOnly={!!origin}
          placeholder="https://example.com"
          autoFocus={!origin}
        />
      </label>
      <label>
        Username
        <input name="username" required defaultValue={row?.username} autoComplete="off" autoFocus={!!origin} />
      </label>
      <label>
        Password
        <input
          name="password"
          type="password"
          required={!row || reenter}
          disabled={busy}
          autoComplete="new-password"
          placeholder={reenter ? 'Re-enter the new password' : row ? 'Leave blank to keep your password' : undefined}
        />
      </label>
      <div className="login-actions">
        <Button type="button" disabled={busy} onClick={() => vm.edit()}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={busy}>
          {row ? 'Update login' : 'Save login'}
        </Button>
      </div>
    </form>
  );
}

/** The final deletion confirmation names both the account and the site. */
function DeleteLogin({ vm, row }: Props & { /** Exact selected account. */ row: LoginLabel }) {
  return (
    <div className="login-editor">
      <p>
        Delete the login for{' '}
        <strong>
          <bdi>{row.username}</bdi>
        </strong>{' '}
        on <bdi>{row.origin}</bdi>?
      </p>
      <div className="login-actions">
        <Button autoFocus onClick={() => vm.edit()}>
          Cancel
        </Button>
        <Button variant="secondary" className="login-delete" disabled={vm.state.busy} onClick={() => vm.remove()}>
          Delete login
        </Button>
      </div>
    </div>
  );
}

/** Show full origins. Never infer which account the person wants to use. */
function LoginRow({ vm, row }: Props & { /** Metadata only. */ row: LoginLabel }) {
  const { mode, busy } = useViewModel(vm);
  return (
    <li className="login-row">
      <div>
        <strong>
          <bdi>{mode === 'manage' ? row.origin : row.username}</bdi>
        </strong>
        {mode === 'manage' && (
          <p>
            <bdi>{row.username}</bdi>
          </p>
        )}
      </div>
      <div className="login-actions">
        {mode === 'pick' && (
          <Button variant="secondary" disabled={busy} onClick={() => void vm.fill(row.id)}>
            Fill
          </Button>
        )}
        <Button disabled={busy} onClick={() => vm.edit('edit', row.id)}>
          {mode === 'offer' ? 'Update' : 'Edit'}
        </Button>
        {mode === 'manage' && (
          <Button disabled={busy} className="login-delete" onClick={() => vm.edit('delete', row.id)}>
            Delete
          </Button>
        )}
      </div>
    </li>
  );
}

/** Search is kept in this view alone and discarded on close or revocation. */
function LoginListView({ vm }: Props) {
  const { list, mode, busy } = useViewModel(vm);
  const [search, setSearch] = useState('');
  const term = search.trim().toLowerCase();
  const rows = list?.rows.filter((row) =>
    [row.username, row.origin].some((field) => field.toLowerCase().includes(term)),
  );
  if (!rows) return null;
  const manage = mode === 'manage';
  return (
    <>
      <div className="login-row">
        {manage && !!list?.rows.length ? (
          <input
            type="search"
            autoComplete="off"
            aria-label="Search website or username"
            placeholder="Search website or username"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        ) : (
          <p>{rows.length ? (manage ? 'Saved logins' : 'Choose an account.') : 'No saved logins.'}</p>
        )}
        <Button
          variant={mode === 'pick' && !!rows.length ? 'text' : 'primary'}
          disabled={busy}
          onClick={() => vm.edit('add')}
        >
          Add login
        </Button>
      </div>
      {rows.length > 0 && (
        <ul>
          {rows.map((row) => (
            <LoginRow key={row.id} vm={vm} row={row} />
          ))}
        </ul>
      )}
      {term && !rows.length && <p>No matching logins.</p>}
    </>
  );
}

/** Invalidated lists expose a fresh, explicit retry. An expired offer can only be closed. */
function LoginContents({ vm }: Props) {
  const { list, id, mode, error, editor, busy } = useViewModel(vm);
  const row = list?.rows.find((entry) => entry.id === id);
  return (
    <div className="personal-logins">
      {mode === 'manage' && <p>Encrypted on this device for this profile.</p>}
      {error && (
        <StatusLine live className="login-error">
          {MESSAGES[error]}
        </StatusLine>
      )}
      {busy && !list && <StatusLine live>Opening saved logins…</StatusLine>}
      {!list && error && mode === 'manage' && (
        <Button variant="secondary" onClick={() => void vm.open('manage')}>
          Try again
        </Button>
      )}
      {list && !editor && <LoginListView vm={vm} />}
      {editor === 'delete' && row && <DeleteLogin vm={vm} row={row} />}
      {(editor === 'add' || editor === 'edit') && <Editor vm={vm} />}
    </div>
  );
}

/** Mount only on the visible settings section. Never read the vault at browser startup. */
export function PersonalPasswords({ vm }: Props) {
  useEffect(() => {
    void vm.open('manage');
    return () => vm.close();
  }, [vm]);
  return <LoginContents vm={vm} />;
}

/** Explicit account selection is presented in trusted chrome with cancellation focused. */
export function PasswordButton({ vm }: Props) {
  const { visible, list, mode } = useViewModel(vm);
  const title = mode === 'offer' ? 'Save or update a login?' : 'Personal passwords';
  return (
    <>
      <IconButton
        icon="key"
        className="nav-btn"
        id="personal-passwords"
        label="Personal passwords"
        onClick={() => void vm.open('pick')}
      />
      {createPortal(
        <Dialog
          id="password-overlay"
          open={visible}
          hidden={!visible}
          onClose={() => vm.close()}
          focusId="password-close"
          fallbackFocusId="personal-passwords"
          className="shell-overlay"
          label={title}
        >
          {visible && (
            <div className="shell-dialog password-dialog">
              <header>
                <h2>{title}</h2>
              </header>
              {list?.origin && (
                <p className="login-origin">
                  <bdi>{list.origin}</bdi>
                </p>
              )}
              <LoginContents vm={vm} />
              <footer>
                <Button variant="secondary" id="password-close" onClick={() => vm.close()}>
                  {mode === 'offer' ? 'Not now' : 'Close'}
                </Button>
              </footer>
            </div>
          )}
        </Dialog>,
        document.body,
      )}
    </>
  );
}
