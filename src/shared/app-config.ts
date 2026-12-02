export const CARLO_THEMES = [
  { id: 'Nord', label: 'Nord', kind: 'dark' },
  { id: 'Default Dark Modern', label: 'Default Dark Modern', kind: 'dark' },
  { id: 'Default Dark+', label: 'Default Dark+', kind: 'dark' },
  { id: 'Visual Studio Dark', label: 'Visual Studio Dark', kind: 'dark' },
  { id: 'Default Light Modern', label: 'Default Light Modern', kind: 'light' },
  { id: 'Default Light+', label: 'Default Light+', kind: 'light' },
  { id: 'Visual Studio Light', label: 'Visual Studio Light', kind: 'light' },
] as const;

export type CarloThemeId = (typeof CARLO_THEMES)[number]['id'];
export type CarloThemeKind = (typeof CARLO_THEMES)[number]['kind'];

export const CARLO_DEFAULT_THEME: CarloThemeId = 'Nord';

/**
 * - `allow-all`: every permission the agent asks for is granted, and its most permissive mode is used.
 * - `ask`: permission requests show up under the comment they belong to.
 */
export type CarloAgentPermissions = 'allow-all' | 'ask';

/** An agent speaking ACP (Agent Client Protocol) over stdio, e.g. `claude-agent-acp`, `codex-acp`, `opencode acp`. */
export interface CarloAgentConfig {
  command: string;
  args: string[];
  env: Record<string, string>;
  permissions: CarloAgentPermissions;
}

/**
 * A local speech-to-text program for dictating comments, e.g. sherpa-onnx with Parakeet.
 * It gets a 16 kHz mono WAV file (where `{file}` appears in `args`, else as the last
 * argument) and prints the text on stdout, plain or as a JSON line with a `text` field.
 */
export interface CarloSpeechConfig {
  command: string;
  args: string[];
  /**
   * Start listening as soon as a new comment bubble opens: never, only for bubbles
   * opened with the comment shortcut (Ctrl+Alt+C), or for every new comment.
   */
  autoStart: CarloSpeechAutoStart;
}

export type CarloSpeechAutoStart = 'off' | 'shortcut' | 'always';

export interface CarloUserConfig {
  theme: CarloThemeId;
  mainView: {
    fontFamily: string;
    fontSize: number;
    tabSize: number;
    wordWrap: boolean;
    formatOnSave: boolean;
    organizeImportsOnSave: boolean;
  };
  treeView: {
    fontFamily: string;
  };
  updates: {
    /** Check GitHub for a newer Carlo release shortly after launch and once a day. */
    checkAutomatically: boolean;
  };
  /** The agent review comments are sent to; null turns commenting off. */
  agent: CarloAgentConfig | null;
  /** The program comments are dictated through; null hides the microphone button. */
  speech: CarloSpeechConfig | null;
}

export function defaultUserConfig(): CarloUserConfig {
  return {
    theme: CARLO_DEFAULT_THEME,
    mainView: {
      fontFamily:
        "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace",
      fontSize: 14,
      tabSize: 2,
      wordWrap: true,
      formatOnSave: true,
      organizeImportsOnSave: true,
    },
    treeView: {
      fontFamily:
        "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace",
    },
    updates: {
      checkAutomatically: true,
    },
    agent: null,
    speech: null,
  };
}

function nonEmptyString(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim().length > 0 ? value : fallback;
}

function numberInRange(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback;
}

function booleanValue(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function agentValue(value: unknown): CarloAgentConfig | null {
  if (!value || typeof value !== 'object') return null;
  const agent = value as Partial<Record<keyof CarloAgentConfig, unknown>>;
  if (typeof agent.command !== 'string' || agent.command.trim().length === 0) return null;
  const args = Array.isArray(agent.args) ? agent.args.filter((arg): arg is string => typeof arg === 'string') : [];
  const env: Record<string, string> = {};
  if (agent.env && typeof agent.env === 'object') {
    for (const [key, entry] of Object.entries(agent.env)) if (typeof entry === 'string') env[key] = entry;
  }
  return { command: agent.command.trim(), args, env, permissions: agent.permissions === 'ask' ? 'ask' : 'allow-all' };
}

function speechValue(value: unknown): CarloSpeechConfig | null {
  if (!value || typeof value !== 'object') return null;
  const speech = value as Partial<Record<keyof CarloSpeechConfig, unknown>>;
  if (typeof speech.command !== 'string' || speech.command.trim().length === 0) return null;
  const args = Array.isArray(speech.args) ? speech.args.filter((arg): arg is string => typeof arg === 'string') : [];
  const autoStart =
    speech.autoStart === 'shortcut' || speech.autoStart === 'always' ? speech.autoStart : 'off';
  return { command: speech.command.trim(), args, autoStart };
}

function themeIdValue(value: unknown, fallback: CarloThemeId): CarloThemeId {
  return typeof value === 'string' && CARLO_THEMES.some((theme) => theme.id === value)
    ? (value as CarloThemeId)
    : fallback;
}

export function mergeUserConfig(
  defaults: CarloUserConfig,
  config: Partial<CarloUserConfig> | undefined,
): CarloUserConfig {
  return {
    theme: themeIdValue(config?.theme, defaults.theme),
    mainView: {
      fontFamily: nonEmptyString(config?.mainView?.fontFamily, defaults.mainView.fontFamily),
      fontSize: numberInRange(config?.mainView?.fontSize, defaults.mainView.fontSize, 8, 40),
      tabSize: numberInRange(config?.mainView?.tabSize, defaults.mainView.tabSize, 1, 12),
      wordWrap: booleanValue(config?.mainView?.wordWrap, defaults.mainView.wordWrap),
      formatOnSave: booleanValue(config?.mainView?.formatOnSave, defaults.mainView.formatOnSave),
      organizeImportsOnSave: booleanValue(
        config?.mainView?.organizeImportsOnSave,
        defaults.mainView.organizeImportsOnSave,
      ),
    },
    treeView: {
      fontFamily: nonEmptyString(config?.treeView?.fontFamily, defaults.treeView.fontFamily),
    },
    updates: {
      checkAutomatically: booleanValue(
        config?.updates?.checkAutomatically,
        defaults.updates.checkAutomatically,
      ),
    },
    agent: config?.agent === undefined ? defaults.agent : agentValue(config.agent),
    speech: config?.speech === undefined ? defaults.speech : speechValue(config.speech),
  };
}
