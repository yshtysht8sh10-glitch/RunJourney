import * as Application from 'expo-application';
import { Platform } from 'react-native';
import { createSaveDraftProfiler } from '@/repositories/save-draft-performance';
import { diagnosticLog } from './diagnostic-log';

export function testSaveDraftProfiler(purpose: 'running'|'cycling') {
  if (Platform.OS !== 'android' || Application.applicationId !== 'app.runjourney.mobile.test') return;
  return createSaveDraftProfiler({ now: () => performance.now(), wallNow: () => Date.now(), activityCode: purpose === 'running' ? 0 : 1,
    context: run => {
      // Lazy Test-only lookup avoids a database/session initialization cycle.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { MeasurementSessions } = require('./measurement-sessions') as typeof import('./measurement-sessions');
      return MeasurementSessions.performanceContext(purpose, run.id, Date.parse(run.startedAt));
    },
    emit: (runId, row) => diagnosticLog('SAVE_DRAFT_PERFORMANCE', `${runId}:save-perf:${row.sequence}`, row.outcome === 1 ? 'FAILED' : row.outcome === 2 ? 'SAVED_DIAGNOSTICS_WARNING' : 'COMPLETED',
      { runId, performance: row }, purpose),
  });
}
