import { existsSync } from 'node:fs';
import { importRows } from './snapshot';
import { inputFile, readSnapshot, writeProtected } from './private';

// Accept an ASCII hex stream over the terminal only. No personal data in
// command arguments, temporary files, console history, diagnostics or Git.
if (!process.stdin.isTTY || existsSync(inputFile))
  throw new Error('A fresh snapshot and interactive input are required.');
process.stdin.setRawMode(true);
process.stdin.setEncoding('ascii');
let payload = '';
const timer = setTimeout(() => process.exit(2), 150000);
process.stdin.on('data', (chunk: string) => {
  try {
    if (chunk.includes('\x03')) process.exit(2);
    payload += chunk;
    if (payload.length > 1500000) throw new Error();
    if (!payload.includes('!')) return;
    clearTimeout(timer);
    const [hex] = payload.split('!');
    if (!/^(?:[a-f0-9]{2})+$/.test(hex)) throw new Error();
    const raw = Buffer.from(hex, 'hex');
    const { report, accounts } = importRows(JSON.parse(raw.toString('utf8')));
    writeProtected(inputFile, raw);
    const check = importRows(readSnapshot());
    if (check.accounts.length !== accounts.length) throw new Error();
    const { pairs, ...totals } = report;
    console.log('VERIFIED ' + JSON.stringify(totals));
    process.exit(0);
  } catch {
    console.log('Snapshot intake failed validation.');
    process.exit(1);
  }
});
console.log('READY');
