import '../../src/styles.css';
import { mountPreview } from '../preview-support/mount';
import { DuplicateWorkspace } from '../../src/features/duplicates/Workspace';
import { examples } from './examples';
import type { Request, User } from '../../src/features/duplicates/model';

async function localApi<T>(user: User, request: Request): Promise<T> {
  const result = await fetch('/api/review', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Preview-User': user },
    body: JSON.stringify(request),
  });
  const value = await result.json();
  if (!result.ok) throw new Error(value.error || 'The local review service is unavailable.');
  return value;
}
mountPreview(<DuplicateWorkspace api={localApi} examples={examples} />);
