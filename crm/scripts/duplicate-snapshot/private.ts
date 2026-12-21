import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Snapshot } from './snapshot';

// This folder is deliberately outside the worktree and all served asset roots.
export const directory = fileURLToPath(new URL('../../../../private-crm.local/', import.meta.url));
export const inputFile = resolve(directory, 'accounts.dpapi');
export function protect(data: Buffer, open = false) {
  const operation = open ? 'Unprotect' : 'Protect';
  const result = spawnSync(
    'pwsh.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      "$ErrorActionPreference='Stop'; $bytes=[Convert]::FromBase64String([Console]::In.ReadToEnd()); [Console]::Write([Convert]::ToBase64String([System.Security.Cryptography.ProtectedData]::" +
        operation +
        '($bytes,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser)))',
    ],
    { windowsHide: true, input: data.toString('base64'), encoding: 'utf8', maxBuffer: 10_000_000 },
  );
  if (result.status !== 0 || !result.stdout.trim()) throw new Error('Windows account protection failed.');
  return Buffer.from(result.stdout.trim(), 'base64');
}
export function readSnapshot(): Snapshot {
  return JSON.parse(protect(readFileSync(inputFile), true).toString('utf8'));
}
export function writeProtected(file: string, data: Buffer) {
  mkdirSync(directory, { recursive: true });
  const sealed = protect(data);
  if (!protect(sealed, true).equals(data)) throw new Error('Unable to verify encrypted data.');
  writeFileSync(file, sealed, { flag: 'wx' });
}
