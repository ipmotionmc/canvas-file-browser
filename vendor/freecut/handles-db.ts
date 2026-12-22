/** Takes the place of the editor's IndexedDB of file handles. A handle here is a path in the project. */
import { mediaSources, projectFile } from './workspace'

export type HandleKind = 'workspace' | 'media' | 'project-folder'
export interface HandleRecord {
  key: string; kind: HandleKind; id: string; handle: any; name: string; pickedAt: number
  lastSeenPath?: string; lastSeenSize?: number; lastSeenMtime?: number; activeWorkspaceId?: string
}
export async function getHandle(kind: HandleKind, id: string): Promise<HandleRecord | null> {
  const source = kind === 'media' && mediaSources.get(id)
  if (!source) return null
  const handle = projectFile(source.path, source.mtime)
  return { key: kind + ':' + id, kind, id, handle, name: handle.name, pickedAt: 0, lastSeenPath: source.path, lastSeenSize: source.size, lastSeenMtime: source.mtime }
}
export async function saveHandle(record: Omit<HandleRecord, 'key'>) {
  if (record.kind === 'media' && record.handle?.info) mediaSources.set(record.id, { path: record.handle.info.path, size: record.lastSeenSize, mtime: record.lastSeenMtime })
}
export async function deleteHandle(kind: HandleKind, id: string) { if (kind === 'media') mediaSources.delete(id) }
export const getWorkspaceHandleRecord = async () => null
export const listKnownWorkspaces = async (): Promise<HandleRecord[]> => []
export const saveWorkspaceHandleRecord = async (_: unknown) => {}
export const activateWorkspaceHandle = async (_: string) => null
export const removeKnownWorkspace = async (_: string) => {}
export const ensureKnownWorkspaceForCurrent = async () => {}
export type HandlePermissionState = 'granted' | 'prompt' | 'denied'
export const queryHandlePermission = async (_: unknown): Promise<HandlePermissionState> => 'granted'
export const requestHandlePermission = async (_: unknown): Promise<HandlePermissionState> => 'granted'
export const isFileSystemAccessSupported = () => true
