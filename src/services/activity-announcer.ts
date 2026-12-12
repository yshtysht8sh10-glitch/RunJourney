import type { ActivityKind } from '@/domain/measurement-profile';
import type { OwnershipState } from './measurement-ownership';
type Announcer = typeof import('../../modules/run-announcer').default;
type Packet = Record<string, unknown> & { runId: string; ended?: boolean };

/** Only the bridge representation is namespaced. Raw RUN IDs and stored records stay untouched. */
export function activityVoiceId(kind: ActivityKind, id: string) {
  if (id.startsWith('preview-')) return `preview-cues-${kind}-${id}`;
  return kind === 'cycling' ? `cycling:${id}` : id;
}
function mapPacket(value: unknown, rawId: string, voiceId: string): unknown {
  if (typeof value === 'string') return value === rawId || value.startsWith(rawId + ':') ? voiceId + value.slice(rawId.length) : value;
  if (Array.isArray(value)) return value.map(v => mapPacket(v, rawId, voiceId));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, mapPacket(v, rawId, voiceId)]));
  return value;
}

/** Modern batch-only adapter. Control requests never call the unscoped Native START/STOP APIs. */
export function createActivityAnnouncer(kind: ActivityKind, native: Announcer,
  readOwner: () => Promise<OwnershipState>, report: (error: unknown) => void = () => {}) {
  let queue: Promise<unknown> = Promise.resolve();
  let previewSerial = 0;
  const submit = (packet: Packet) => {
    const work = queue.then(async () => {
      const ownership = await readOwner(), owner = ownership.binding;
      const preview = packet.runId.startsWith('preview-');
      if (preview && owner) throw Error('ACTIVITY_VOICE_PREVIEW_DURING_MEASUREMENT');
      if (preview && native.diagnostics().running) throw Error('ACTIVITY_VOICE_PREVIEW_SERVICE_BUSY');
      if (!preview && packet.measurementGeneration !== ownership.generation) throw Error('ACTIVITY_VOICE_GENERATION');
      if (owner && (owner.purpose !== kind || owner.sessionId !== packet.runId ||
        owner.status !== 'ACTIVE' && !(packet.ended && ['STOPPING', 'FINISH_FAILED'].includes(owner.status)))) throw Error('ACTIVITY_VOICE_BINDING');
      if (owner && packet.measurementGeneration !== owner.generation) throw Error('ACTIVITY_VOICE_GENERATION');
      if (!owner && !packet.ended && !preview) throw Error('ACTIVITY_VOICE_NO_OWNER');
      if (!owner && packet.activityControl && !(preview && packet.activityControl === 'stop')) return;
      const mapped = mapPacket(packet, packet.runId, activityVoiceId(kind, packet.runId)) as Packet;
      if (preview) delete mapped.measurementGeneration;
      if (preview) delete mapped.activityControl;
      await native.notifyBatch!(JSON.stringify({ ...mapped, activity: kind,
        ...(owner ? { measurementGeneration: owner.generation } : {}),
        ...(preview ? { previewLeaseMs: packet.ended ? 0 : packet.previewLeaseMs ?? 30000 } : {}),
        ...(kind === 'cycling' ? { cyclingVoiceEnabled: true, cyclingEnd: !!packet.ended } : {}) }));
    });
    queue = work.catch(error => { report(error); });
    return work;
  };
  const control = (id: string, generation: number, activityControl: string, data: Record<string, unknown>) => {
    void submit({ runId: id, measurementGeneration: generation, activityControl, ended: activityControl === 'stop', notices: [], ...data }).catch(() => {});
  };
  const idFor = (id: string) => activityVoiceId(kind, id);
  return {
    flush: () => queue,
    forRun(id: string, generation: number): Announcer {
      if (!id || !Number.isSafeInteger(generation) || generation < 0) throw Error('ACTIVITY_VOICE_CONTEXT');
      if ((native.activityVoiceVersion?.() ?? 0) < 1 || !native.notifyBatch) throw Error('ACTIVITY_VOICE_NATIVE_UNSUPPORTED');
      const legacy = () => { throw Error('ACTIVITY_VOICE_REQUIRES_BATCH'); };
      return {
        activityVoiceVersion: () => 1,
        start: (startedAt, interval) => control(id, generation, 'start', { activityStartedAt: startedAt, activityIntervalMs: interval }),
        stop: () => control(id, generation, 'stop', { muted: true, cancelCandidate: true, paused: true }),
        updateClock: (activeMs, paused, confirmedActiveMs) => control(id, generation, 'clock', { activeMs, paused, confirmedActiveMs }),
        updateDistance: distanceMeters => control(id, generation, 'distance', { distanceMeters }),
        notifyBatch: text => { const packet = JSON.parse(text) as Packet;
          if (!packet || typeof packet.runId !== 'string' || !packet.runId || packet.runId !== id && !packet.runId.startsWith('preview-')) return Promise.reject(Error('ACTIVITY_VOICE_PACKET'));
          return submit({ ...packet, ...(packet.runId.startsWith('preview-') ? {} : { measurementGeneration: generation }) }); },
        transition: legacy, updateAnnouncement: legacy,
        test: message => { const now = Date.now(), runId = `preview-voice-${now}-${++previewSerial}`;
          void submit({ runId, previewLeaseMs: 30000, notices: [{ id: `${runId}:test`, type: 'VOICE_PREVIEW', priority: 40,
            message, generatedAt: now, expiresAt: now + 30000, data: { runId, simulation: true } }] }).catch(() => {}); },
        diagnostics: () => native.diagnostics(),
        pacePeriodicVersion: () => native.pacePeriodicVersion?.() ?? 0,
        pacePeriodicState: (runId, key) => native.pacePeriodicState?.(idFor(runId), key) ?? 'null',
        paceAnnouncementBaseline: () => {
          try { const value = JSON.parse(native.paceAnnouncementBaseline?.() ?? 'null');
            return value?.runId === idFor(id) ? JSON.stringify(mapPacket(value, idFor(id), id)) : 'null';
          } catch { return 'null'; }
        },
        finishGoalCues: runId => runId === id || runId.startsWith('preview-')
          ? native.finishActivityGoalCues?.(idFor(runId), runId.startsWith('preview-') ? 0 : generation) ?? false : false,
        voiceLog: async limit => {
          const rows = JSON.parse(await native.voiceLog?.(limit) ?? '[]');
          if (!Array.isArray(rows)) throw Error('ACTIVITY_VOICE_LOG');
          return JSON.stringify(rows.filter(row => {
            const runId = row?.runId ?? row?.data?.runId;
            if(row?.data?.activity==='cycling')return kind==='cycling';
            return typeof runId === 'string' && (kind === 'cycling'
              ? runId.startsWith('cycling:') || runId.startsWith('preview-cues-cycling-')
              : !runId.startsWith('cycling:') && !runId.startsWith('preview-cues-cycling-'));
          }));
        },
        compactVoiceStats: runId => native.compactVoiceStats?.(idFor(runId)) ?? Promise.resolve('{}'),
        compactVoicePage: (runId, offset, end) => native.compactVoicePage?.(idFor(runId), offset, end) ?? Promise.resolve('{}'),
      };
    },
  };
}
