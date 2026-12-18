import type { Rect, ReplayCamera } from './types'
export const clone = <T>(value: T): T => structuredClone(value)
export function fail(message: string): never { throw new Error(message) }
export const object = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v)
export const string = (v: unknown, max = 200000): v is string => typeof v === 'string' && v.length <= max && !v.includes('\0')
export const id = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(v) && !Object.hasOwn(Object.prototype, v) && v !== 'prototype'
export const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
export const name = (v: unknown): v is string => string(v, 240) && v.length > 0 && !/[\/\\\x00-\x1f]/.test(v) && v !== '.' && v !== '..'
export const validRect = (v: unknown): v is Rect => object(v) && [v.x, v.y, v.width, v.height].every(finite) && Math.abs(v.x) <= 1e7 && Math.abs(v.y) <= 1e7 && v.width > 0 && v.height > 0 && v.width <= 1e6 && v.height <= 1e6
export function validContent(v: { resourceId: string; unavailable?: unknown }, resources: object) {
  if (v.unavailable === undefined) return typeof v.resourceId === 'string' && Object.hasOwn(resources, v.resourceId)
  const info = v.unavailable
  return v.resourceId === '' && object(info) && Number.isSafeInteger(info.size) && info.size >= 0 &&
    ['size', 'budget', 'format', 'unreadable'].includes(info.reason) && Object.keys(info).length === 2
}
export const validCamera = (v: unknown): v is ReplayCamera => object(v) && [v.x, v.y, v.zoom].every(finite) && v.zoom >= 1e-6 && v.zoom <= 1e6 && Math.abs(v.x) <= 1e7 && Math.abs(v.y) <= 1e7
