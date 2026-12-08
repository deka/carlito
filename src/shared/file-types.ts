import type { LanguageId } from './language-registry';
import type { RemoteWorkspaceInfo } from './remote-types';

export interface OpenFileResult {
  uri: string;
  path: string;
  languageId: LanguageId;
  content: string;
  /** Not text: `content` is empty and the file is offered to the OS default app. */
  binary?: boolean;
}

export interface ReadFileRequest {
  path: string;
}

export interface ReadFileResult {
  content: string;
  /** Not text: `content` is empty rather than undecodable bytes. */
  binary?: boolean;
}

export interface ReadFileDataUrlResult {
  dataUrl: string;
}

export interface ReadPdfResult {
  bytes: Uint8Array;
}

export interface SaveFileRequest {
  path: string;
  content: string;
}

export interface SaveFileResult {
  ok: true;
}

export interface SaveAsDialogRequest {
  content: string;
  suggestedName?: string;
}

export interface SaveAsDialogResult {
  path: string;
  uri: string;
  languageId: LanguageId;
}

export interface FileCreateRequest {
  parentPath: string;
  name: string;
}

export interface FileDeleteRequest {
  path: string;
}

export interface FileCopyRequest {
  sourcePath: string;
  destinationDirectory: string;
}

export interface FileMoveRequest {
  sourcePath: string;
  destinationDirectory: string;
}

export interface FileRenameRequest {
  path: string;
  newName: string;
}

export interface FileOperationResult {
  path: string;
  uri: string;
}

export interface WorkspaceFolderResult {
  rootUri: string;
  rootPath: string;
  name: string;
  /** Set when the folder is on another machine, reached over SSH. */
  remote?: RemoteWorkspaceInfo;
}

/** A recently opened workspace folder, as listed on the Welcome screen. */
export interface RecentWorkspace {
  /** Absolute folder path, or `ssh://host/path` for a remote folder. */
  path: string;
  /** Folder name (falls back to the full path for a filesystem root). */
  name: string;
  /** Path shortened for display (`~` for the home directory). */
  displayPath: string;
}

export interface RecentWorkspaceRequest {
  path: string;
}

export type GitFileStatus =
  | 'added'
  | 'modified'
  | 'deleted'
  | 'renamed'
  | 'untracked'
  | 'ignored'
  | 'conflict';

export interface FileTreeNode {
  name: string;
  path: string;
  uri: string;
  type: 'file' | 'directory';
  gitStatus?: GitFileStatus;
  children?: FileTreeNode[];
}

/** The staged version of a file (what the editor gutter compares with). */
export interface GitBaselineResult {
  isGitRepo: boolean;
  /** Empty when the index has no entry for the file (untracked). */
  content?: string;
}

/**
 * Changes of a file as in VS Code's Source Control: index → work tree for the
 * Changes section, HEAD → index for Staged Changes (`staged`).
 */
export interface GitDiffRequest {
  path: string;
  staged: boolean;
}

/** Both sides of a changed text file; a side missing from its version is empty. */
export interface GitTextDiffResult {
  isGitRepo: boolean;
  original: string;
  /** The index version (staged diffs); undefined when the right side is the work tree. */
  modified?: string;
}

/** Both sides of a changed image as data URLs; a side is absent when the image was added or deleted. */
export interface GitImageDiffResult {
  original?: string;
  modified?: string;
}

export interface GitChangedFile {
  path: string;
  uri: string;
  relativePath: string;
  /** Combined status, as shown in the file tree. */
  status: GitFileStatus;
  /** Status of the change recorded in the index; undefined when nothing is staged. */
  staged?: GitFileStatus;
  /** Status of the work-tree change not yet staged; undefined when the work tree matches the index. */
  unstaged?: GitFileStatus;
  /** Previous path of a staged rename or copy. */
  originalPath?: string;
}

export interface GitBranchInfo {
  /** Current branch; undefined when HEAD is detached. */
  name?: string;
  upstream?: string;
  ahead: number;
  behind: number;
}

export interface GitBranchResult {
  isGitRepo: boolean;
  branch?: GitBranchInfo;
  /** Changed files inside the workspace (staged, unstaged or untracked); undefined when unknown. */
  changedFiles?: number;
}

export interface GitStatusResult {
  isGitRepo: boolean;
  rootPath?: string;
  branch?: GitBranchInfo;
  files: GitChangedFile[];
}

export interface GitActionResult {
  ok: boolean;
  /** Combined, trimmed git output (stdout on success, stderr/stdout on failure). */
  output: string;
}

export type GitPullResult = GitActionResult;

/** Stage or unstage absolute paths inside the repository containing `rootPath`. */
export interface GitPathsRequest {
  rootPath: string;
  paths: string[];
}

export interface GitCommitRequest {
  rootPath: string;
  message: string;
}

export interface WorkspaceSearchOptions {
  isRegex?: boolean;
  isCaseSensitive?: boolean;
  isWordMatch?: boolean;
}

export interface WorkspaceSearchRequest extends WorkspaceSearchOptions {
  query: string;
  maxResults?: number;
  /** Comma-separated globs or paths; only matching files are searched. */
  includes?: string;
  /** Comma-separated globs or paths to skip. */
  excludes?: string;
  /** Honour .gitignore files and the default excluded folders (default true). */
  useIgnoreFiles?: boolean;
}

export interface WorkspaceSearchMatch {
  path: string;
  uri: string;
  lineNumber: number;
  column: number;
  /** Excerpt of the line around the match (long lines are clipped), starting at `previewStart`. */
  preview: string;
  /** UTF-16 index in the line where `preview` starts. */
  previewStart: number;
  /** UTF-16 indices of the match in the whole line. */
  matchStart: number;
  matchEnd: number;
}

/** Text of the match, taken from its preview excerpt. */
export function searchMatchText(match: WorkspaceSearchMatch): string {
  return match.preview.slice(match.matchStart - match.previewStart, match.matchEnd - match.previewStart);
}

export interface WorkspaceSearchResult {
  matches: WorkspaceSearchMatch[];
  truncated: boolean;
  /** Set when the query could not run (invalid regex, unreadable root…). */
  error?: string;
}

/** One replacement inside a line; offsets are UTF-16 indices into the line text (BOM excluded). */
export interface WorkspaceReplaceEdit {
  lineNumber: number;
  start: number;
  end: number;
  /** Text expected between `start` and `end`; the edit is skipped if the file changed. */
  expected: string;
  replacement: string;
}

export interface WorkspaceReplaceRequest {
  files: { path: string; edits: WorkspaceReplaceEdit[] }[];
}

export interface WorkspaceReplaceFileResult {
  path: string;
  applied: number;
  skipped: number;
  error?: string;
}

export interface WorkspaceReplaceResult {
  files: WorkspaceReplaceFileResult[];
}

export interface WorkspaceChangedEvent {
  rootPath: string;
  path?: string;
  eventType: 'rename' | 'change';
}
