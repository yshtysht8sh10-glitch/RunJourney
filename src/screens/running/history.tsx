import { useCallback, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';

import { RecoveryExperiment } from '@/components/recovery-experiment';
import * as Application from 'expo-application';
import {activityRoute,useActivityRuntime} from '@/components/activity-runtime';
import type { summarizeGroup } from '@/domain/history-groups';
import { historyRows } from '@/domain/history-list';
import { BuildInfo } from '@/components/build-info';
import { RunHistoryItem } from '@/types/run';
import { historyElapsed, type HistoryTimeDisplay } from '@/repositories/history-display';

const dateFormatter = new Intl.DateTimeFormat('ja-JP', {
  year: 'numeric', month: '2-digit', day: '2-digit',
});
const timeFormatter = new Intl.DateTimeFormat('ja-JP', {
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function formatRunDateTime(value: string | undefined) {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
}

export default function HistoryScreen() {
  const runtime=useActivityRuntime(),{service:RunService,historyDisplay:HistoryDisplaySettings,groups:Groups}=runtime;
  const [timeDisplay, setTimeDisplay] = useState<HistoryTimeDisplay>('timestamps');
  const [runs, setRuns] = useState<RunHistoryItem[]>([]);
  const [groupViews,setGroupViews]=useState<{id:string;value:ReturnType<typeof summarizeGroup>}[]>([]);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState('');
  const load = useCallback(async () => {
    try { const display = await HistoryDisplaySettings.get(); const page = await RunService.getHistoryPage(); setTimeDisplay(display); setRuns(page); setHasMore(page.length === 100); setLoadError('');
      if(runtime.richHistory&&Application.applicationId === 'app.runjourney.mobile.test') {
        const groups=await Groups.get();
        const views=await Promise.allSettled(groups.map(async g=>({id:g.id,value:await Groups.preview(g.memberIds,g.continuous)})));
        setGroupViews(views.filter((r):r is PromiseFulfilledResult<{id:string;value:ReturnType<typeof summarizeGroup>}>=>(r.status==='fulfilled')).map(r=>r.value));
        if(views.some(r=>r.status==='rejected'))setLoadError('一部グループを確認できないため元RUNを個別表示します。');
      }
    }
    catch (error) { setLoadError(error instanceof Error ? error.message : '履歴を読み込めませんでした'); }
  }, [runtime,RunService,HistoryDisplaySettings,Groups]);

  useFocusEffect(useCallback(() => { load().catch(() => undefined); }, [load]));

  const refresh = async () => {
    setRefreshing(true);
    try { await load(); } finally { setRefreshing(false); }
  };
  const more = async () => {
    if (!hasMore || loadingMore || refreshing || loadError) return;
    setLoadingMore(true);
    try { const page = await RunService.getHistoryPage(100,runs.length); setRuns(current => [...current,...page.filter(row => !current.some(r => r.id === row.id))]); setHasMore(page.length === 100); }
    catch (error) { setLoadError(error instanceof Error ? error.message : '履歴を読み込めませんでした'); }
    finally { setLoadingMore(false); }
  };

  const visibleRows = historyRows(runs, groupViews);
  return (
    <View style={styles.background}>
      <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
        <Text style={styles.title}>{runtime.kind==='cycling'?'サイクリング履歴':'履歴'}</Text>
        {loadError ? <Text accessibilityRole="alert" style={styles.emptyText}>履歴の読み込みに失敗しました。{loadError}</Text> : null}
        {runtime.richHistory&&<Pressable testID="open-trash" accessibilityRole="button" onPress={() => router.push(activityRoute(runtime.kind,'trash'))} style={{ paddingHorizontal: 24, paddingVertical: 14 }}><Text style={styles.date}>ごみ箱 ›</Text></Pressable>}
        <View style={styles.buildInfo}><BuildInfo /></View>
        <FlatList
          ListHeaderComponent={runtime.richHistory&&Application.applicationId === 'app.runjourney.mobile.test' ? <><Pressable accessibilityRole="button" onPress={()=>router.push(activityRoute(runtime.kind,'history-groups'))} style={{paddingVertical:16}}><Text style={styles.date}>表示グループを作成・解除 ›</Text></Pressable><RecoveryExperiment /></> : null}
          data={visibleRows}
          keyExtractor={(item) => item.id}
          onEndReached={() => { void more(); }}
          onEndReachedThreshold={0.5}
          contentContainerStyle={runs.length ? styles.list : styles.emptyList}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor="#E85D2A" />}
          ListEmptyComponent={loadError ? null : <View style={styles.empty}><Text style={styles.emptyTitle}>まだ記録がありません</Text><Text style={styles.emptyText}>{runtime.kind==='cycling'?'最初のサイクリングを始めましょう。':'最初のランニングを始めましょう。'}</Text></View>}
          renderItem={({ item }) => {
            const group = 'groupValue' in item ? item.groupValue : null;
            const normal = 'groupValue' in item ? null : item;
            const started = formatRunDateTime(item.startedAt);
            const ended = formatRunDateTime(group?.endedAt ?? normal?.endedAt);
            const distance = group?.recordedDistanceMeters ?? normal!.distanceMeters;
            const active = group?.recordedRunningMs ?? normal!.activeRunningTime;
            const speed = group ? (active > 0 ? distance / active * 3600 : null) : normal!.kmPerHour;
            return (
              <Pressable accessibilityRole="button" accessibilityLabel={group ? `表示グループ ${group.memberIds.length} RUNの詳細` : '走行履歴の詳細'} onPress={() => router.push(group ? activityRoute(runtime.kind,'history-group-detail',{id:item.id.slice(8)}) : activityRoute(runtime.kind,'run-detail',{id:item.id}))} style={styles.row}>
                <View testID="history-when" style={styles.when}>
                  <View style={styles.dateTime}>
                  <Text testID="history-date" style={styles.date}>{started ? dateFormatter.format(started) : '日付不明'}</Text>
                  {group && <Text style={{color:'#A4D8B5',fontSize:12}}>● {group.memberIds.length} RUN</Text>}
                  <Text testID="history-times" style={styles.times}>
                    {timeDisplay === 'elapsed' ? `経過 ${historyElapsed(item.startedAt, group?.endedAt ?? normal!.endedAt)}` : `${started ? timeFormatter.format(started) : '開始時刻不明'} → ${ended ? timeFormatter.format(ended) : '終了時刻不明'}`}
                  </Text>
                  </View>
                  <View testID="history-divider" style={styles.divider} />
                  <Text testID="history-details" style={styles.details}>詳細 ›</Text>
                </View>
                <View testID="history-primary" style={styles.primary}>
                  <Text testID="history-active-time" style={styles.activeTime}>実走 {Math.floor(active / 60000)}分</Text>
                  <Text testID="history-distance" style={[styles.distance,group ? {color:'#A4D8B5'} : null]}>{(distance / 1000).toFixed(2)} km</Text>
                  <Text testID="history-speed" style={styles.activeTime}>平均 {speed !== null && Number.isFinite(speed) ? speed.toFixed(1) : '—'} km/h</Text>
                </View>
              </Pressable>
            );
          }}
        />
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  background: { flex: 1, backgroundColor: '#111418' }, container: { flex: 1 },
  title: { color: '#F5F2EB', fontSize: 38, fontWeight: '700', paddingHorizontal: 24, paddingTop: 28, paddingBottom: 18 },
  buildInfo: { paddingHorizontal: 24, paddingBottom: 12 },
  list: { paddingHorizontal: 24, paddingBottom: 32 }, emptyList: { flexGrow: 1 },
  row: { paddingVertical: 12 },
  when: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dateTime: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', flexShrink: 1, gap: 8 },
  divider: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: '#363A3F' },
  details: { color: '#777B80', fontSize: 12 },
  primary: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', columnGap: 12, rowGap: 6, marginTop: 6, paddingLeft: 8 },
  date: { color: '#F5F2EB', fontSize: 16, fontWeight: '600', flexShrink: 1 },
  times: { color: '#C7CACD', fontSize: 15, flexShrink: 1, fontVariant: ['tabular-nums'] },
  activeTime: { color: '#F5F2EB', fontSize: 16, fontWeight: '600', flexShrink: 1, fontVariant: ['tabular-nums'] },
  distance: { color: '#E85D2A', fontSize: 21, fontWeight: '700', flexShrink: 1, fontVariant: ['tabular-nums'] },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: 80 },
  emptyTitle: { color: '#F5F2EB', fontSize: 20, fontWeight: '700' }, emptyText: { color: '#777B80', fontSize: 15, marginTop: 8 },
});
