// Keep existing audit bookmarks working. Use a separate query key so Agency's
// selected section survives a trip to Duplicate Records.
export const duplicateRecordsPath = '/settings?tab=duplicateRecords';
export const duplicateAuditPath = duplicateRecordsPath + '&duplicateView=audit';

export function duplicateView(params: URLSearchParams) {
  const tab = params.get('tab');
  if (tab === 'duplicateAudit') return 'audit';
  if (tab !== 'duplicateRecords') return null;
  return params.get('duplicateView') === 'audit' ? 'audit' : 'review';
}
