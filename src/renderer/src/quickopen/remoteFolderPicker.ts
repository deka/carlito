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

/**
 * Step 2: the folder on `host`. Connects on Enter and stays open to show why it
 * failed. Returns `connect` instead when the tabs of the current machine must be
 * settled first (that asks with a native dialog, which cannot sit on top of the
 * input); they are closed only once the folder is open.
 */
async function pathStep(host: string, initialPath: string, error?: string, connectNow = false): Promise<PathStep> {
  const quickInput = await getService(IQuickInputService);
  const input = quickInput.createInputBox();
  input.title = `${title}: ${host}`;
  input.step = 2;
  input.totalSteps = 2;
  input.value = initialPath;
  input.prompt = pathPrompt;
  input.ignoreFocusOut = true;
  const showError = (message: string) => {
    input.prompt = pathPrompt;
    input.validationMessage = message;
    input.severity = Severity.Error;
  };
  if (error) showError(error);

  return new Promise((resolve) => {
    let result: PathStep = { action: 'cancel' };
    let connecting = false;
    const connect = async () => {
      if (connecting) return;
      const path = input.value.trim() || '~';
      if (isMachineSwitch(host) && !connectNow) {
        result = { action: 'connect', path };
        input.hide();
        return;
      }
      connecting = true;
      input.busy = true;
      input.enabled = false;
      input.validationMessage = undefined;
      input.prompt = `Connecting to ${host}…`;
      const opened = await window.api.workspace
        .openRemote(host, path)
        .catch((reason: unknown) => ({ ok: false as const, error: reason instanceof Error ? reason.message : String(reason) }));
      connecting = false;
      input.busy = false;
      input.enabled = true;
      if (opened.ok) {
        await showOpenedFolder(opened.folder);
        result = { action: 'done' };
        input.hide();
      } else {
        showError(opened.error);
      }
    };
    const disposables = [
      input.onDidChangeValue(() => {
        input.validationMessage = undefined;
      }),
      input.onDidAccept(() => void connect()),
      input.onDidHide(() => {
        disposables.forEach((disposable) => disposable.dispose());
        input.dispose();
        resolve(result);
      }),
    ];
    input.show();
    if (connectNow) void connect();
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
  const recent = options.recentPath ? parseRemoteWorkspace(options.recentPath) : undefined;
  if (recent) {
    await pickPathAndConnect(recent.host, recent.path, options.error);
    return;
  }
  const host = await pickHost();
  if (host) await pickPathAndConnect(host, '~');
}
