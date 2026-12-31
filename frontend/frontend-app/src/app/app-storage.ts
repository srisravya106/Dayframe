import { isDevMode } from '@angular/core';
import { localStoreStorageKey, type StorageLike } from './local-store';
import { timerStorageKey } from './timer-state';

class MemoryStorage implements StorageLike {
  private readonly values = new Map<string, string>();

  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}

const memoryStorage = new MemoryStorage();
let previousPersistentDataCleared = false;

export function appStorage(): StorageLike & Pick<Storage, 'removeItem'> {
  if (isDevMode()) return localStorage;
  if (!previousPersistentDataCleared) {
    previousPersistentDataCleared = true;
    for (const key of [localStoreStorageKey, timerStorageKey]) {
      try { localStorage.removeItem(key); }
      catch (error) {
        if (error instanceof DOMException && error.name === 'SecurityError') {
          console.warn('Could not clear previous persistent Dayframe data from browser storage.');
        } else {
          throw error;
        }
      }
    }
  }
  return memoryStorage;
}
