import {activityVoiceId} from '@/services/activity-announcer';
import {useActivityResourceBlocked} from '@/components/activity-environment';
import { useCallback, useMemo, useRef, useState } from 'react';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import Constants from 'expo-constants';
import { Alert, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {activityRoute,useActivityRuntime,useActivityDiagnostics} from '@/components/activity-runtime';
import { ActiveRun } from '@/types/run';
import { diagnosticReport, latestDiagnosticRun } from '@/utils/auto-stop-diagnostics';
import { isStandaloneTest } from '@/utils/build';
import { verifyVoiceLog } from '@/domain/voice-log';
import { summarizeStopLatency } from '@/domain/stop-latency';
import { summarizeFieldRun } from '@/domain/field-summary';
import { DetectorJournalControls, DetectorJournalDetails } from '@/components/detector-journal-controls';
import { CompactVoiceDiagnostics } from '@/components/compact-voice-diagnostics';

export default function Diagnostics() {
  const runtime=useActivityRuntime();
  const blocked=useActivityResourceBlocked(runtime.kind);
  const ports=runtime.diagnostics;
  if(blocked)return <SafeAreaView><Text>別用途の計測中は診断・試聴・マーカーを操作できません。記録は保持しています。</Text></SafeAreaView>;
  return ports?<EnabledDiagnostics/>:<SafeAreaView><Text>この運動種別の診断は未接続です。元データは保持しています。</Text></SafeAreaView>;
}
function EnabledDiagnostics(){
  const {repository:RunRepository,runSettings:RunSettings,transfer:{exportVoiceLog},kind}=useActivityRuntime();
  const {voice:VoiceAnnouncement,audio:AdaptiveAudio,cues:GoalCues}=useActivityDiagnostics();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const [run, setRun] = useState<ActiveRun | null>(null);
  const [settings, setSettings] = useState({ autoStop: false, break: false });
  const [error, setError] = useState('');
  const [voiceLog, setVoiceLog] = useState('[]');
  const [exportingVoice, setExportingVoice] = useState(false);
  const [latency, setLatency] = useState<ReturnType<typeof summarizeStopLatency> | null>(null);
  const voiceExportLock = useRef(false);
  const load = useCallback(async () => {
    if (!isStandaloneTest()) return;
    try {
      setVoiceLog(await VoiceAnnouncement.debugLog());
      const [active, page, storedSettings] = await Promise.all([RunRepository.getActiveRun(), RunRepository.getHistoryPage(1), RunSettings.get()]);
      const saved = id ? await RunRepository.getRun(id) : page.length ? await RunRepository.getRun(page[0].id) : null;
      setRun(id ? saved : latestDiagnosticRun(active, saved ? [saved] : []));
      setSettings(storedSettings); setError(await RunRepository.getStorageWarning() ?? '');
    } catch { setError('診断情報を読み込めませんでした'); }
  }, [id,RunRepository,RunSettings,VoiceAnnouncement]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  const report = useMemo(() => run ? diagnosticReport(run, String(Constants.expoConfig?.extra?.buildGitHash ?? 'unknown')) : null, [run]);
  const payload = report ? JSON.stringify({ ...report, currentSettings: settings, voice: VoiceAnnouncement.diagnostics() }) : '';
  // Keep the phone view light; Copy/Share includes the retained full report.
  const display = report ? JSON.stringify({ observation: report.observation, quality: report.quality, actualEvents: report.actualEvents,
    actualCounts: report.actualDiagnostics ? Object.fromEntries(Object.entries(report.actualDiagnostics.counts).filter(([key]) => !key.startsWith('GPS_OBS_'))) : null, legacyReplay: report.legacyV4Replay,
    currentReplayCounts: report.currentReplay.diagnostics?.counts,
    latestEntries: (report.actualDiagnostics?.entries ?? report.currentReplay.diagnostics?.entries ?? []).slice(-20) }, null, 2) : '';
  const copy = async () => { try { await Clipboard.setStringAsync(payload); Alert.alert('コピーしました', 'この会話へ貼り付けてください。'); } catch (err) { Alert.alert('コピーできませんでした', String(err)); } };
  const share = async () => { try { await Share.share({ message: payload, title: 'RunJourney Auto Stop Diagnostics' }); } catch (err) { Alert.alert('共有できませんでした', String(err)); } };
  const exportVoice = async () => {
    if (voiceExportLock.current) return;
    voiceExportLock.current = true; setExportingVoice(true);
    try {
      const full = await VoiceAnnouncement.debugLog(20000);
      const summary = summarizeStopLatency(JSON.parse(full), run?activityVoiceId(kind,run.id):undefined);
      setLatency(summary);
      await exportVoiceLog(JSON.stringify({ version: 2, entries: JSON.parse(full), verification: verifyVoiceLog(full), latencySummary: summary, fieldSummary: run ? summarizeFieldRun(JSON.parse(full), activityVoiceId(kind,run.id)) : null, noise: AdaptiveAudio.diagnostics() }));
    } catch (e) { Alert.alert('出力できませんでした', String(e)); }
    finally { voiceExportLock.current = false; setExportingVoice(false); }
  };
  return <SafeAreaView style={styles.screen}>
    <View style={{paddingHorizontal:24,paddingTop:8,paddingBottom:12}}>
      <Text style={{color:'#FFFFFF',fontSize:22,fontWeight:'700',marginBottom:8}}>Auto Stop Diagnostics</Text>
      {isStandaloneTest() && <Pressable style={styles.button} onPress={() => router.push(activityRoute(kind,'sensor-diagnostics'))}><Text style={styles.text}>加速度・ジャイロ診断（Test）</Text></Pressable>}
      {isStandaloneTest() && <DetectorJournalControls buildGitHash={String(Constants.expoConfig?.extra?.buildGitHash ?? 'unknown')} />}
      {isStandaloneTest() && <Pressable style={styles.button} onPress={() => router.push(activityRoute(kind,'marker-poc'))}><Text style={styles.text}>実停止マーカー（OpenComm2 Test PoC）</Text></Pressable>}
    </View>
    <ScrollView contentContainerStyle={styles.content}>
    <Pressable onPress={() => id ? router.replace(activityRoute(kind,'run-detail',{id})) : router.replace(activityRoute(kind,'settings'))} style={styles.button}><Text style={styles.text}>‹ 戻る</Text></Pressable>
    {!isStandaloneTest() ? <Text style={styles.text}>Standalone Test版専用です。</Text> : <>
      <DetectorJournalDetails buildGitHash={String(Constants.expoConfig?.extra?.buildGitHash ?? 'unknown')} />
      <CompactVoiceDiagnostics runId={run?.id} />
      <Pressable accessibilityRole="button" onPress={load} style={styles.button}><Text style={styles.text}>最新情報に更新</Text></Pressable>
      <Text style={styles.text}>音声デバッグログ（端末内・最大20,000イベント / 20MB / 7日）</Text>
      <Pressable accessibilityRole="button" disabled={exportingVoice} style={styles.button} onPress={exportVoice}><Text style={styles.text}>{exportingVoice ? '音声ログを出力中…' : '音声ログ JSONをExport'}</Text></Pressable>
      <Pressable accessibilityRole="button" disabled={exportingVoice} style={styles.button} onPress={() => {
        setExportingVoice(true);
        void VoiceAnnouncement.debugLog(20000).then(text => setLatency(summarizeStopLatency(JSON.parse(text), run?activityVoiceId(kind,run.id):undefined)))
          .catch(error => Alert.alert('集計できませんでした', String(error))).finally(() => setExportingVoice(false));
      }}><Text style={styles.text}>停止・通知の遅延サマリーを集計</Text></Pressable>
      {latency && <Text selectable style={styles.log}>{JSON.stringify({ stages: latency.stages, reasons: latency.reasons, candidateCount: latency.candidates.length, limitations: latency.limitations, noise: AdaptiveAudio.diagnostics() }, null, 2)}</Text>}
      <Text style={styles.text}>以下は履歴を作らない試聴です。折り返しは7km/60分の半分を再現します。カウントダウンは下記のNative pulseによる検証を使います。</Text>
      <Text style={styles.text}>画面OFF検証：実RUNと同じNative foreground pulse・案内判定・音声キューを使用。距離/時計は合成入力、履歴と設定は保存しません。200→190→10m（または60→50→10秒）、約22秒。実GPS配信の検証とは異なります。</Text>
      {(['distance','time'] as const).map(kind=><Pressable key={'probe-'+kind} accessibilityRole="button" style={styles.button} onPress={()=>void GoalCues.probe(kind).catch(e=>Alert.alert('画面OFF試聴できませんでした',String(e)))}><Text style={styles.text}>画面OFF {kind==='distance'?'距離':'時間'}カウントダウン（実RUN音声経路・履歴なし）</Text></Pressable>)}
      {(['half-distance','half-time'] as const).map(kind=><Pressable key={kind} accessibilityRole="button" style={styles.button} onPress={()=>void GoalCues.preview(kind).catch(e=>Alert.alert('テストできませんでした',String(e)))}><Text style={styles.text}>{({'half-distance':'距離の折り返し','half-time':'時間の折り返し','countdown-distance':'距離カウントダウン','countdown-time':'時間カウントダウン'})[kind]}をテスト（履歴なし）</Text></Pressable>)}
      {(['RUN_STARTED','GOAL_WARNING'] as const).map(type=><Pressable key={type} accessibilityRole="button" style={styles.button} onPress={()=>void VoiceAnnouncement.previewRunNotice(type).catch(e=>Alert.alert('テストできませんでした',String(e)))}><Text style={styles.text}>{type==='RUN_STARTED'?'START設定音声':'終了予告音声'}をテスト（履歴なし）</Text></Pressable>)}
      {(['KILOMETER_LAP','FIVE_MINUTES','PACE_WARNING','AUTO_STOP_CONFIRMED','AUTO_RESUME_CONFIRMED'] as const).map(type=><Pressable key={type} accessibilityRole="button" style={styles.button} onPress={()=>void VoiceAnnouncement.previewRunNotice(type).catch(e=>Alert.alert('テストできませんでした',String(e)))}><Text style={styles.text}>{({KILOMETER_LAP:'ペース走1km差分（今回遅い・累積早い）',FIVE_MINUTES:'5分案内',PACE_WARNING:'ペース走案内',AUTO_STOP_CONFIRMED:'Auto Stop停止',AUTO_RESUME_CONFIRMED:'Auto Stop再開'})[type]}をテスト（履歴なし）</Text></Pressable>)}
      <Text selectable style={styles.log}>{JSON.stringify(JSON.parse(voiceLog).slice(-12), null, 2)}</Text>
      {!!error && <Text accessibilityRole="alert" style={styles.text}>{error}</Text>}
      {!report ? <Text style={styles.text}>{error || '記録がありません'}</Text> : <>
        <Text style={styles.text}>Run snapshot: Auto Stop {report.featuresSnapshot.autoStop ? 'ON' : 'OFF'} / Break {report.featuresSnapshot.break ? 'ON' : 'OFF'}</Text>
        <Text style={styles.text}>保存GPS {report.rawPointCount}件 / 保存イベント {report.actualEvents.length}件</Text>
        {report.observation && <Text style={styles.text}>観測 {report.observation.observationCount}件 / バッファ最大 {report.observation.maxBufferSize}件</Text>}
        <Text style={styles.text}>実記録と仮想再判定は別表示です。旧版には実診断ログがありません。座標は共有しません。</Text>
        <Pressable accessibilityRole="button" onPress={copy} style={styles.button}><Text style={styles.text}>診断ログをコピー</Text></Pressable>
        <Pressable accessibilityRole="button" onPress={share} style={styles.button}><Text style={styles.text}>診断ログを共有</Text></Pressable>
        <Text style={styles.text}>画面は直近20件。コピー/共有には保持中の全診断を含みます。</Text>
        <Text selectable style={styles.log}>{display}</Text>
      </>}
    </>}
  </ScrollView></SafeAreaView>;
}
const styles = StyleSheet.create({ screen: { flex: 1, backgroundColor: '#111418' }, content: { padding: 24, paddingBottom: 48 },
  title: { color: '#F5F2EB', fontSize: 25, fontWeight: '700', marginVertical: 24 }, text: { color: '#F5F2EB', fontSize: 15, lineHeight: 25 },
  log: { color: '#A6A7A9', fontSize: 12, lineHeight: 18, marginTop: 24 }, button: { minHeight: 52, backgroundColor: '#33424C', borderRadius: 12, padding: 14, marginTop: 12 } });
