import { useEffect, useState } from 'react';
import {
  CARLO_THEMES,
  defaultUserConfig,
  type CarloAgentConfig,
  type CarloAgentPermissions,
  type CarloSpeechAutoStart,
  type CarloSpeechConfig,
  type CarloThemeId,
  type CarloUserConfig,
} from '@shared/app-config';
import { useSettingsStore } from '../store/useSettingsStore';

function agentCommandLine(agent: CarloAgentConfig | null): string {
  return agent ? [agent.command, ...agent.args].join(' ') : '';
}

/** The command line typed in the settings, split on spaces; env vars are kept from the config file. */
function agentFromCommandLine(line: string, previous: CarloAgentConfig | null, permissions: CarloAgentPermissions): CarloAgentConfig | null {
  const [command, ...args] = line.trim().split(/\s+/).filter(Boolean);
  if (!command) return null;
  return { command, args, env: previous?.env ?? {}, permissions };
}

function speechCommandLine(speech: CarloSpeechConfig | null): string {
  return speech ? [speech.command, ...speech.args].join(' ') : '';
}

function speechFromCommandLine(line: string, autoStart: CarloSpeechAutoStart): CarloSpeechConfig | null {
  const [command, ...args] = line.trim().split(/\s+/).filter(Boolean);
  return command ? { command, args, autoStart } : null;
}

export function SettingsPanel() {
  const config = useSettingsStore((state) => state.config);
  const configPath = useSettingsStore((state) => state.configPath);
  const isLoading = useSettingsStore((state) => state.isLoading);
  const isOpen = useSettingsStore((state) => state.isOpen);
  const closeSettings = useSettingsStore((state) => state.closeSettings);
  const saveSettings = useSettingsStore((state) => state.saveSettings);
  const [draft, setDraft] = useState<CarloUserConfig>(config);
  const [agentLine, setAgentLine] = useState(() => agentCommandLine(config.agent));
  const [agentPermissions, setAgentPermissions] = useState<CarloAgentPermissions>(config.agent?.permissions ?? 'allow-all');
  const [speechLine, setSpeechLine] = useState(() => speechCommandLine(config.speech));
  const [speechAutoStart, setSpeechAutoStart] = useState<CarloSpeechAutoStart>(config.speech?.autoStart ?? 'off');
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setDraft(config);
    setAgentLine(agentCommandLine(config.agent));
    setAgentPermissions(config.agent?.permissions ?? 'allow-all');
    setSpeechLine(speechCommandLine(config.speech));
    setSpeechAutoStart(config.speech?.autoStart ?? 'off');
  }, [config, isOpen]);

  if (!isOpen) return null;

  async function save(): Promise<void> {
    setIsSaving(true);
    try {
      await saveSettings({
        ...draft,
        agent: agentFromCommandLine(agentLine, draft.agent, agentPermissions),
        // An untouched line keeps the args as written in the config file (they may hold spaces).
        speech:
          speechLine === speechCommandLine(draft.speech) && draft.speech
            ? { ...draft.speech, autoStart: speechAutoStart }
            : speechFromCommandLine(speechLine, speechAutoStart),
      });
      closeSettings();
    } catch (error) {
      console.error(error);
      window.alert(error instanceof Error ? error.message : 'Failed to save settings.');
    } finally {
      setIsSaving(false);
    }
  }

  function resetDefaults(): void {
    setDraft(defaultUserConfig());
    setAgentLine('');
    setAgentPermissions('allow-all');
    setSpeechLine('');
    setSpeechAutoStart('off');
  }

  return (
    <div className="settings-backdrop" role="presentation" onMouseDown={closeSettings}>
      <section
        aria-labelledby="settings-title"
        aria-modal="true"
        className="settings-panel"
        role="dialog"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="settings-header">
          <div>
            <h2 id="settings-title">Settings</h2>
            <p>Configure the editor basics Carlo supports.</p>
          </div>
          <button className="settings-close" onClick={closeSettings} title="Close" aria-label="Close Settings">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m5 5 6 6M11 5l-6 6" /></svg>
          </button>
        </header>

        <label className="settings-field">
          <span>Theme</span>
          <select
            autoFocus
            disabled={isLoading || isSaving}
            onChange={(event) =>
              setDraft((prev) => ({ ...prev, theme: event.target.value as CarloThemeId }))
            }
            value={draft.theme}
          >
            {CARLO_THEMES.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>

        <label className="settings-field">
          <span>Main editor font</span>
          <input
            disabled={isLoading || isSaving}
            onChange={(event) =>
              setDraft((prev) => ({
                ...prev,
                mainView: { ...prev.mainView, fontFamily: event.target.value },
              }))
            }
            placeholder="Font family"
            value={draft.mainView.fontFamily}
          />
        </label>

        <div className="settings-grid">
          <label className="settings-field">
            <span>Editor font size</span>
            <input
              disabled={isLoading || isSaving}
              max={40}
              min={8}
              onChange={(event) =>
                setDraft((prev) => ({
                  ...prev,
                  mainView: { ...prev.mainView, fontSize: Number(event.target.value) },
                }))
              }
              type="number"
              value={draft.mainView.fontSize}
            />
          </label>

          <label className="settings-field">
            <span>Tab size</span>
            <input
              disabled={isLoading || isSaving}
              max={12}
              min={1}
              onChange={(event) =>
                setDraft((prev) => ({
                  ...prev,
                  mainView: { ...prev.mainView, tabSize: Number(event.target.value) },
                }))
              }
              type="number"
              value={draft.mainView.tabSize}
            />
          </label>
        </div>

        <label className="settings-field">
          <span>Tree view font</span>
          <input
            disabled={isLoading || isSaving}
            onChange={(event) =>
              setDraft((prev) => ({
                ...prev,
                treeView: { ...prev.treeView, fontFamily: event.target.value },
              }))
            }
            placeholder="Font family"
            value={draft.treeView.fontFamily}
          />
        </label>

        <label className="settings-checkbox">
          <input
            checked={draft.mainView.wordWrap}
            disabled={isLoading || isSaving}
            onChange={(event) =>
              setDraft((prev) => ({
                ...prev,
                mainView: { ...prev.mainView, wordWrap: event.target.checked },
              }))
            }
            type="checkbox"
          />
          <span>Word wrap</span>
        </label>

        <label className="settings-checkbox">
          <input
            checked={draft.mainView.formatOnSave}
            disabled={isLoading || isSaving}
            onChange={(event) =>
              setDraft((prev) => ({
                ...prev,
                mainView: { ...prev.mainView, formatOnSave: event.target.checked },
              }))
            }
            type="checkbox"
          />
          <span>Format on save</span>
        </label>

        <label className="settings-checkbox">
          <input
            checked={draft.mainView.organizeImportsOnSave}
            disabled={isLoading || isSaving}
            onChange={(event) =>
              setDraft((prev) => ({
                ...prev,
                mainView: { ...prev.mainView, organizeImportsOnSave: event.target.checked },
              }))
            }
            type="checkbox"
          />
          <span>Organize imports on save</span>
        </label>

        <label className="settings-checkbox">
          <input
            checked={draft.updates.checkAutomatically}
            disabled={isLoading || isSaving}
            onChange={(event) =>
              setDraft((prev) => ({
                ...prev,
                updates: { ...prev.updates, checkAutomatically: event.target.checked },
              }))
            }
            type="checkbox"
          />
          <span>Check for updates automatically</span>
        </label>

        <label className="settings-field">
          <span>Agent command (ACP)</span>
          <input
            disabled={isLoading || isSaving}
            onChange={(event) => setAgentLine(event.target.value)}
            placeholder="e.g. claude-agent-acp, codex-acp, opencode acp"
            spellCheck={false}
            value={agentLine}
          />
        </label>

        <label className="settings-field">
          <span>Agent permissions</span>
          <select
            disabled={isLoading || isSaving || agentLine.trim().length === 0}
            onChange={(event) => setAgentPermissions(event.target.value as CarloAgentPermissions)}
            value={agentPermissions}
          >
            <option value="allow-all">Allow everything</option>
            <option value="ask">Ask under the comment</option>
          </select>
        </label>

        <p className="settings-path">Comments are sent to this agent; without one, commenting is off.</p>

        <label className="settings-field">
          <span>Dictation command (speech to text)</span>
          <input
            disabled={isLoading || isSaving}
            onChange={(event) => setSpeechLine(event.target.value)}
            placeholder="e.g. sherpa-onnx-offline … (gets a WAV file, prints the text)"
            spellCheck={false}
            value={speechLine}
          />
        </label>

        <p className="settings-path">
          Adds a microphone button to comments. The recording is passed as a WAV file, at{' '}
          <code>{'{file}'}</code> or at the end.
        </p>

        <label className="settings-field">
          <span>Start dictation</span>
          <select
            disabled={isLoading || isSaving || speechLine.trim().length === 0}
            onChange={(event) => setSpeechAutoStart(event.target.value as CarloSpeechAutoStart)}
            value={speechAutoStart}
          >
            <option value="off">With the microphone button</option>
            <option value="shortcut">As soon as a comment opens with Ctrl+Alt+C</option>
            <option value="always">As soon as any new comment opens</option>
          </select>
        </label>

        {configPath ? <p className="settings-path">Config file: {configPath}</p> : null}

        <footer className="settings-actions">
          <button disabled={isSaving} onClick={resetDefaults} type="button">
            Reset Defaults
          </button>
          <span className="settings-spacer" />
          <button disabled={isSaving} onClick={closeSettings} type="button">
            Cancel
          </button>
          <button className="settings-save" disabled={isLoading || isSaving} onClick={() => void save()} type="button">
            {isSaving ? 'Saving…' : 'Save changes'}
          </button>
        </footer>
      </section>
    </div>
  );
}
