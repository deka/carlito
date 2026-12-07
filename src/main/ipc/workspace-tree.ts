import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { FileTreeNode } from '@shared/file-types';
import { gitStatusForNode, type GitStatusContext } from './git-status';
import { ignoredNames } from './ignored-paths';
import type { WorkspaceDirEntry, WorkspaceFs } from '../remote/workspace-fs';

interface ListTreeOptions {
  recursive?: boolean;
  gitStatus?: GitStatusContext;
}

function sortEntries<T extends WorkspaceDirEntry>(entries: T[]): T[] {
  return entries
    .filter((entry) => !ignoredNames.has(entry.name))
    .sort((a, b) =>
      a.isDirectory === b.isDirectory ? a.name.localeCompare(b.name) : a.isDirectory ? -1 : 1,
    );
}

function treeNode(
  path: string,
  entry: WorkspaceDirEntry,
  options: ListTreeOptions,
  children: FileTreeNode[] | undefined,
): FileTreeNode {
  return {
    name: entry.name,
    path,
    uri: pathToFileURL(path).toString(),
    type: entry.isDirectory ? 'directory' : 'file',
    gitStatus: gitStatusForNode(path, entry.isDirectory, options.gitStatus),
    children,
  };
}

/** Builds the tree from a flat `find` listing (relative paths, parents before children). */
function treeFromDescendants(rootPath: string, entries: WorkspaceDirEntry[], options: ListTreeOptions): FileTreeNode[] {
  const childrenOf = new Map<string, WorkspaceDirEntry[]>();
  for (const entry of entries) {
    const slash = entry.name.lastIndexOf('/');
    const parent = slash < 0 ? '' : entry.name.slice(0, slash);
    const list = childrenOf.get(parent) ?? [];
    list.push({ name: entry.name.slice(slash + 1), isDirectory: entry.isDirectory });
    childrenOf.set(parent, list);
  }
  const build = (relativeDir: string): FileTreeNode[] =>
    sortEntries(childrenOf.get(relativeDir) ?? []).map((entry) => {
      const relativePath = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;
      const children = entry.isDirectory ? build(relativePath) : undefined;
      return treeNode(join(rootPath, relativePath), entry, options, children);
    });
  return build('');
}

export async function listTree(
  fs: WorkspaceFs,
  rootPath: string,
  options: ListTreeOptions = {},
): Promise<FileTreeNode[]> {
  if (options.recursive && fs.listDescendants) {
    return treeFromDescendants(rootPath, await fs.listDescendants(rootPath, ignoredNames), options);
  }
  const entries = sortEntries(await fs.listDirectory(rootPath));
  return Promise.all(
    entries.map(async (entry) => {
      const path = join(rootPath, entry.name);
      const children =
        entry.isDirectory && options.recursive ? await listTree(fs, path, options).catch(() => []) : undefined;
      return treeNode(path, entry, options, children);
    }),
  );
}
