import { useCallback, useState } from 'react';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {activityRoute,useActivityRuntime} from '@/components/activity-runtime';
import { RunRecord } from '@/types/run';
import { effectiveRun } from '@/utils/run-model';
import { isStandaloneTest } from '@/utils/build';
import { RunSummary } from '@/domain/pages';
import NativeRunPages from '@/components/native-run-pages';
import PaceWorkoutReport from '@/components/pace-workout-report';
import { RunDetailSummary } from '@/components/run-detail-summary';
import { RouteMapEntry } from '@/components/route-map-entry';

export default function RunDetail() {
  const runtime=useActivityRuntime(),{repository:RunRepository}=runtime;
  const { id } = useLocalSearchParams<{ id: string }>();
  const [summary,setSummary]=useState<RunSummary|null>(null),[error,setError]=useState('');
  useFocusEffect(useCallback(()=>{
    let mounted=true;
    if(runtime.kind==='cycling'&&(typeof id!=='string'||!id.trim()||id.length>256)){
      setError('記録IDを確認できません');return()=>{mounted=false;};
    }
    RunRepository.pagedSource(id).summary().then(value=>{
      if(value.error||runtime.kind==='cycling'&&value.trashedAt!=null)throw new Error(value.error||'ごみ箱の記録です');
      if(mounted){setSummary(value);setError('');}
    }).catch(e=>{if(mounted)setError(`履歴メタデータを読み込めませんでした: ${String(e)}`);});
    return()=>{mounted=false;};
  },[id,RunRepository,runtime.kind]));
  if(error)return <SafeAreaView style={styles.screen}><Text style={styles.text}>{error} 原本は保持されています。</Text><Pressable onPress={()=>router.replace(activityRoute(runtime.kind,'history'))}><Text style={styles.text}>履歴へ戻る</Text></Pressable></SafeAreaView>;
  if(!summary||summary.id!==id)return <SafeAreaView style={styles.screen}><Text style={styles.text}>メタデータを確認中…</Text></SafeAreaView>;
  if(!runtime.richHistory)return <SafeAreaView style={styles.screen}><ScrollView contentContainerStyle={styles.content}>
    <Text style={styles.title}>サイクリング詳細</Text><RunDetailSummary summary={summary}/><Text style={styles.text}>保存GPS {summary.pointCount}点</Text><RouteMapEntry id={summary.id}/>
    <Pressable accessibilityRole="button" onPress={()=>router.replace(activityRoute(runtime.kind,'history'))}><Text style={styles.text}>サイクリング履歴へ</Text></Pressable>
  </ScrollView></SafeAreaView>;
  return summary.pointCount>2048 ? <NativeRunPages summary={summary}/> : <LegacyRunDetail/>;
}
function LegacyRunDetail() {
  const {repository:RunRepository,profile,kind,transfer,ui}=useActivityRuntime();
  const {exportAnalysis}=transfer;
  const { id } = useLocalSearchParams<{ id: string }>();
  const [run, setRun] = useState<RunRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useFocusEffect(useCallback(() => {
    let mounted = true;
    RunRepository.getRun(id).then(savedRun => { if (mounted) { const found = savedRun?.trashedAt == null ? savedRun : null; setRun(found); setError(found ? '' : '記録が見つかりません'); } }).catch(() => mounted && setError('履歴を読み込めませんでした'));
    return () => { mounted = false; };
  }, [id,RunRepository]));
  const effective = run ? effectiveRun(run,undefined,profile.distance) : null;
  const change = async (intervalId: string, included: boolean) => {
    if (!run || busy) return;
    setBusy(true);
    try { setRun(await RunRepository.setStopInclusion(run.id, intervalId, included)); }
    catch (err) { Alert.alert('訂正を保存できませんでした', String(err)); }
    finally { setBusy(false); }
  };
  const trash = () => {
    if (!run || busy) return;
    Alert.alert('ごみ箱へ移動', 'この記録をごみ箱へ移動します。7日以内であれば復元できます。', [
      { text: 'キャンセル', style: 'cancel' },
      { text: 'ごみ箱へ移動', style: 'destructive', onPress: async () => {
        setBusy(true);
        try { await RunRepository.moveToTrash(run.id); router.replace(activityRoute(kind,'history')); }
        catch (err) { Alert.alert('ごみ箱へ移動できませんでした', String(err)); }
        finally { setBusy(false); }
      } },
    ]);
  };
  const duration = (ms: number) => `${Math.floor(ms / 60000)}分${Math.floor(ms / 1000) % 60}秒`;
  const clock = (ms: number) => new Date(ms).toLocaleTimeString('ja-JP', { hour12: false });
  const pace = (seconds: number | null) => seconds ? `${Math.floor(Math.round(seconds) / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')} /km` : '—';
  const laps = effective?.laps() ?? [];
  return <SafeAreaView style={styles.screen}><ScrollView contentContainerStyle={styles.content}>
    <Pressable accessibilityRole="button" onPress={() => router.replace(activityRoute(kind,'history'))} style={styles.back}><Text style={styles.text}>‹ 履歴に戻る</Text></Pressable>
    <Text style={styles.title}>走行詳細</Text>
    {!run || !effective ? <Text style={styles.text}>{error || '記録を読み込み中…'}</Text> : <>
      <RunDetailSummary summary={{ ...run, distanceMeters: effective.distanceMeters, activeRunningTime: effective.activeRunningTime, wallClockElapsed: effective.wallClockElapsed, pointCount: run.points.length }} />
      <RouteMapEntry id={run.id} />
      <Text style={styles.title}>走行分析</Text>
      <PaceWorkoutReport key={run.id} runId={run.id} />
      <Text style={styles.subheading}>実走5分ラップ</Text>
      {laps.map((lap, index) => <Text key={index} style={styles.text}>{index + 1} · {duration(lap.durationMs)} · {(lap.distanceMeters / 1000).toFixed(2)} km · {pace(lap.secondsPerKm)}</Text>)}
      <Text style={styles.title}>停止区間</Text>
      {!effective.intervals.length && <Text style={styles.text}>記録された停止区間はありません。</Text>}
      {effective.intervals.map(interval => <View key={interval.id} style={styles.row}>
        <Text style={styles.text}>{interval.kind === 'AUTO_STOP' ? 'Auto Stop（推定）' : 'Break（手動）'}</Text>
        <Text style={styles.text}>{clock(interval.startMs)} → {clock(interval.endMs)} · {duration(interval.durationMs)}</Text>
        <Text style={styles.text}>現在：{interval.included ? '走行に含む' : '走行から除外'}</Text>
        <Pressable testID={`stop-inclusion-${interval.id}`} accessibilityRole="button" disabled={busy || !!run.recovery} onPress={() => change(interval.id, !interval.included)} style={[styles.button, busy && styles.disabled]}><Text style={styles.text}>{interval.included ? '走行から除外する' : '走行に含める'}</Text></Pressable>
      </View>)}
      <Text style={styles.note}>訂正は時間とGPSから再評価した距離へ反映されます。元のGPS・時刻・推定は保持します。GPSが不足する区間や静止中の揺れは、含めても距離が増えないことがあります。</Text>
      <Pressable accessibilityRole="button" onPress={() => router.push(activityRoute(kind,'run-recovery',{id:run.id}))} style={styles.button}><Text style={styles.text}>GPSデータから履歴を復元</Text></Pressable>
      {run.recovery && <Text style={styles.note}>GPS再解析を適用済みです。表示中の停止区間は元の推定です。停止区間の手動訂正は、元の記録へ戻してから行ってください。</Text>}
      <Text style={styles.title}>データ情報・Export</Text>
      <Text style={styles.text}>GPSポイント {run.points.length}件</Text>
      <Text style={styles.note}>Analysis Exportには正確な緯度経度は含まれません。走行日時・活動情報は含まれます。</Text>
      {transfer.available&&<Pressable testID="analysis-export" accessibilityRole="button" disabled={busy} style={styles.button} onPress={async () => {
        if (busy) return;
        setBusy(true);
        try { await exportAnalysis(run); }
        catch (err) { Alert.alert('Exportできませんでした', String(err)); }
        finally { setBusy(false); }
      }}><Text style={styles.text}>Analysis MarkdownをExport</Text></Pressable>}
      {isStandaloneTest() && ui.diagnostics && <Pressable accessibilityRole="button" onPress={() => router.push(activityRoute(kind,'diagnostics',{id:run.id}))} style={styles.button}><Text style={styles.text}>この記録のDiagnostics</Text></Pressable>}
      <Text style={styles.title}>管理操作</Text>
      <Pressable testID="move-to-trash" accessibilityRole="button" disabled={busy} onPress={trash} style={[styles.destructive, busy && styles.disabled]}><Text style={styles.text}>ごみ箱へ移動</Text></Pressable>
    </>}
  </ScrollView></SafeAreaView>;
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#111418' }, content: { padding: 24, paddingBottom: 48 },
  title: { color: '#F5F2EB', fontSize: 25, fontWeight: '700', marginTop: 24, marginBottom: 16 },
  text: { color: '#F5F2EB', fontSize: 16, lineHeight: 26 }, metric: { color: '#E85D2A', fontSize: 22, marginVertical: 16 },
  note: { color: '#A6A7A9', fontSize: 14, lineHeight: 23, marginTop: 20 }, row: { paddingVertical: 16, borderBottomWidth: 1, borderColor: '#30343A' },
  button: { minHeight: 52, backgroundColor: '#33424C', borderRadius: 12, padding: 14, marginTop: 12 }, disabled: { opacity: 0.5 },
  back: { minHeight: 48, justifyContent: 'center', alignSelf: 'flex-start' }, subheading: { color: '#F5F2EB', fontSize: 19, marginVertical: 12 },
  destructive: { minHeight: 52, backgroundColor: '#642D32', borderWidth: 1, borderColor: '#D58B91', borderRadius: 12, padding: 14, marginTop: 12 },
});
