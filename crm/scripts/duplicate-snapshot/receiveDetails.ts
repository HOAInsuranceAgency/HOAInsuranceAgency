import { existsSync } from 'node:fs';
import { readSnapshot, writeProtected } from './private';
import { importRows } from './snapshot';
import { applyDetails, detailFile, loadDetails } from './details';

// Encrypted under the signed-in Windows profile. Never echo account data.
if (!process.stdin.isTTY || existsSync(detailFile))
  throw Error('Requires an empty destination and interactive input.');
process.stdin.setRawMode(true);
process.stdin.setEncoding('ascii');
let stream = '';
const timer = setTimeout(() => process.exit(2), 240000);
process.stdin.on('data', (chunk: string) => {
  try {
    if (chunk.includes('\x03')) process.exit(2);
    stream += chunk;
    if (stream.length > 3000000) throw Error();
    if (!stream.includes('!')) return;
    clearTimeout(timer);
    const hex = stream.split('!')[0];
    if (!/^(?:[a-f0-9]{2})+$/.test(hex)) throw Error();
    const raw = Buffer.from(hex, 'hex'),
      data = JSON.parse(raw.toString('utf8')),
      input = readSnapshot();
    applyDetails(data, input, importRows(input).accounts);
    writeProtected(detailFile, raw);
    const readback = loadDetails(input, importRows(input).accounts)!;
    console.log(
      'VERIFIED ' +
        JSON.stringify({ records: Object.keys(readback.records).length, totals: readback.totals }),
    );
    process.exit(0);
  } catch {
    console.log('Case data validation failed.');
    process.exit(1);
  }
});
console.log('READY');
