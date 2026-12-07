import { getService, IQuickInputService } from '@codingame/monaco-vscode-api/services';
import Severity from '@codingame/monaco-vscode-api/vscode/vs/base/common/severity';
import type { IQuickPickItem } from '@codingame/monaco-vscode-api/vscode/vs/platform/quickinput/common/quickInput';
import { parseRemoteWorkspace } from '@shared/remote-types';
import { isMachineSwitch, prepareMachineSwitch, showOpenedFolder } from '../utils/recentWorkspaces';

interface HostItem extends IQuickPickItem {
  host: string;
}

const title = 'Open Remote Folder (SSH)';
const pathPrompt = 'Folder on the remote machine: an absolute path, or ~ for your home folder';

/** Step 1: a host from ~/.ssh/config, or `user@host` typed in. */
async function pickHost(): Promise<string | undefined> {
  const quickInput = await getService(IQuickInputService);
  const picker = quickInput.createQuickPick<HostItem>();
  picker.title = title;
  picker.step = 1;
  picker.totalSteps = 2;
  picker.placeholder = 'Host from ~/.ssh/config, or user@host';
  picker.busy = true;

  let hosts: string[] = [];
  const updateItems = () => {
    const typed = picker.value.trim();
    const items: HostItem[] = hosts.map((host) => ({ label: host, host }));
    if (typed && !hosts.includes(typed)) items.unshift({ label: typed, description: 'Connect to this host', host: typed });
    picker.items = items;
  };
  window.api.workspace
    .remoteHosts()
    .then((result) => {
      hosts = result.hosts;
      updateItems();
    })
    .catch(console.error)
    .finally(() => {
      picker.busy = false;
    });

  return new Promise((resolve) => {
    let chosen: string | undefined;
    const disposables = [
      picker.onDidChangeValue(updateItems),
      picker.onDidAccept(() => {
        chosen = picker.activeItems[0]?.host ?? (picker.value.trim() || undefined);
        if (chosen) picker.hide();
      }),
      picker.onDidHide(() => {
        disposables.forEach((disposable) => disposable.dispose());
        picker.dispose();
        resolve(chosen);
      }),
    ];
    updateItems();
    picker.show();
  });
}

type PathStep = { action: 'cancel' } | { action: 'connect'; path: string } | { action: 'done' };

interface PathItem extends IQuickPickItem {
  /** `open` opens `path`; `folder` completes the input to `path`. */
  kind: 'open' | 'folder';
  path: string;
}

type Listing = { state: 'loading' } | { state: 'done'; directories: string[] };

/** The folder whose entries complete `value` (`~/src/ca` → `~/src/`, `ca`); undefined when nothing does. */
function completionTarget(value: string): { parent: string; prefix: string } | undefined {
  if (value === '~') return { parent: '~/', prefix: '' };
  const slash = value.lastIndexOf('/');
  if (slash < 0 || !(value.startsWith('/') || value.startsWith('~/'))) return undefined;
  return { parent: value.slice(0, slash + 1), prefix: value.slice(slash + 1) };
}

/**
 * Step 2: the folder on `host`, completed from the folders there as it is
 * typed (Enter on a folder goes into it). Connects on Enter on "Open…" and
 * stays open to show why it failed. Returns `connect` instead when the tabs of
 * the current machine must be settled first (that asks with a native dialog,
 * which cannot sit on top of the picker); they are closed only once the folder
 * is open.
 */
async function pathStep(host: string, initialPath: string, error?: string, connectNow = false): Promise<PathStep> {
  const quickInput = await getService(IQuickInputService);
  const picker = quickInput.createQuickPick<PathItem>();
  picker.title = `${title}: ${host}`;
  picker.step = 2;
  picker.totalSteps = 2;
  picker.placeholder = pathPrompt;
  picker.ignoreFocusOut = true;
  // The items are filtered here, against the last path segment only.
  picker.filterValue = () => '';
  picker.sortByLabel = false;
  picker.value = initialPath;

  const listings = new Map<string, Listing>();
  /** Set when listing failed: the connection itself does not work, so completion stops. */
  let listingError: string | undefined;
  let connectError = error;
  let connecting = false;

  const showMessage = () => {
    if (connecting) {
      picker.validationMessage = `Connecting to ${host}…`;
      picker.severity = Severity.Info;
      return;
    }
    const message = connectError ?? listingError;
    picker.validationMessage = message;
    picker.severity = message ? Severity.Error : Severity.Ignore;
  };

  const render = () => {
    const value = picker.value.trim();
    const openItem: PathItem = {
      kind: 'open',
      path: value || '~',
      label: `$(folder-opened) Open ${value || '~'}`,
      alwaysShow: true,
    };
    const target = completionTarget(value);
    let folders: PathItem[] = [];
    let completes = false;
    if (target) {
      const listing = listings.get(target.parent);
      if (!listing) void list(target.parent);
      else if (listing.state === 'done') {
        const prefix = target.prefix.toLowerCase();
        const names = listing.directories
          .filter((name) => (prefix ? name.toLowerCase().startsWith(prefix) : !name.startsWith('.')))
          .sort((a, b) => a.localeCompare(b));
        folders = names.map((name) => ({
          kind: 'folder',
          path: `${target.parent}${name}/`,
          label: `$(folder) ${name}`,
          alwaysShow: true,
        }));
        // A partial name: Enter completes it rather than trying to open a folder that is not there.
        completes = !!target.prefix && names.length > 0 && !names.includes(target.prefix);
      }
    }
    picker.items = [openItem, ...folders];
    picker.activeItems = [completes ? folders[0]! : openItem];
    picker.busy = connecting || [...listings.values()].some((listing) => listing.state === 'loading');
    showMessage();
  };

  const list = async (parent: string) => {
    if (listingError) return;
    listings.set(parent, { state: 'loading' });
    const result = await window.api.workspace
      .remoteListDirectories(host, parent)
      .catch((reason: unknown) => ({ ok: false as const, error: reason instanceof Error ? reason.message : String(reason) }));
    if (result.ok) {
      listings.set(parent, { state: 'done', directories: result.directories });
    } else {
      listings.delete(parent);
      listingError = result.error;
    }
    render();
  };

  return new Promise((resolve) => {
    let result: PathStep = { action: 'cancel' };
    const connect = async (path: string) => {
      if (connecting) return;
      if (isMachineSwitch(host) && !connectNow) {
        result = { action: 'connect', path };
        picker.hide();
        return;
      }
      connecting = true;
      connectError = undefined;
      picker.enabled = false;
      render();
      const opened = await window.api.workspace
        .openRemote(host, path)
        .catch((reason: unknown) => ({ ok: false as const, error: reason instanceof Error ? reason.message : String(reason) }));
      connecting = false;
      picker.enabled = true;
      if (opened.ok) {
        await showOpenedFolder(opened.folder);
        result = { action: 'done' };
        picker.hide();
      } else {
        connectError = opened.error;
        // It may have worked since: a connection made for opening can list folders too.
        listingError = undefined;
        render();
      }
    };
    const disposables = [
      picker.onDidChangeValue(() => {
        connectError = undefined;
        render();
      }),
      picker.onDidAccept(() => {
        const item = picker.activeItems[0];
        if (item?.kind === 'folder') {
          picker.value = item.path;
          picker.valueSelection = [item.path.length, item.path.length];
          render();
          return;
        }
        void connect(item?.path ?? (picker.value.trim() || '~'));
      }),
      picker.onDidHide(() => {
        disposables.forEach((disposable) => disposable.dispose());
        picker.dispose();
        resolve(result);
      }),
    ];
    render();
    picker.show();
    if (connectNow) void connect(picker.value.trim() || '~');
  });
}

async function pickPathAndConnect(host: string, initialPath: string, error?: string): Promise<void> {
  const step = await pathStep(host, initialPath, error);
  if (step.action !== 'connect') return;
  if (!(await prepareMachineSwitch(host))) return;
  // Same input again, connecting right away; it stays open on failure.
  await pathStep(host, step.path, undefined, true);
}

/**
 * Asks for a host then a folder and opens it in this window. With `recentPath`
 * (a recent `ssh://` folder that failed to open), starts at the folder step
 * showing `error`, so the user can retry or fix the path.
 */
export async function showRemoteFolderPicker(options: { recentPath?: string; error?: string } = {}): Promise<void> {
  try {
    const recent = options.recentPath ? parseRemoteWorkspace(options.recentPath) : undefined;
    if (recent) {
      await pickPathAndConnect(recent.host, recent.path, options.error);
      return;
    }
    const host = await pickHost();
    if (host) await pickPathAndConnect(host, '~/');
  } finally {
    // Drops the connection opened to complete paths, unless opening the folder took it.
    void window.api.workspace.remoteBrowseEnd().catch(() => undefined);
  }
}
