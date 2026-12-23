import { get, put, row, commit } from '../communications/store';
import type { ReminderProgress } from './reminderSources';

const cursorId = 'sales-reminder:progress';
export async function reminderProgress() {
  const previous = await get<ReminderProgress>(cursorId);
  return {
    start: previous?.data,
    async advance(next: ReminderProgress) {
      if (previous?.data.current === next.current && previous?.data.legacy === next.legacy) return;
      // Compare-and-set prevents a late invocation from rewinding another run.
      const progress = row('SALES_REMINDER_PROGRESS',cursorId,next,{previous});
      await commit([put(progress,previous)]);
    },
  };
}
