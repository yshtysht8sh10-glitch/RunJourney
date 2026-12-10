import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text } from "react-native";
import { router } from "expo-router";
import {activityRoute,useActivityRuntime} from '@/components/activity-runtime';
import { RunPage, RunSummary, StreamKind, STREAMS } from "../domain/pages";
import { pagedLapAnalysis } from "../domain/paged-analysis";
import { RunDetailSummary } from './run-detail-summary';
import { RouteMapEntry } from './route-map-entry';
import PaceWorkoutReport from './pace-workout-report';
export default function NativeRunPages({ summary }: { summary: RunSummary }) {
  const {repository:RunRepository,profile,kind,transfer}=useActivityRuntime();
  const {exportPagedRun}=transfer;
  const [page, setPage] = useState<RunPage | null>(null),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""), [analysis, setAnalysis] = useState('');
  const source = RunRepository.pagedSource(summary.id);
  async function work(fn: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    try {
      await fn();
    } catch (e) {
      setMessage(
        `読み出しに失敗しました。原本は保持されています: ${String(e)}`,
      );
    } finally {
      setBusy(false);
    }
  }
  async function load(kind: StreamKind, start = 0) {
    setPage(await source.read(kind, start));
  }
  const button = (label: string, handler: () => void) => (
    <Pressable accessibilityRole="button" disabled={busy} style={styles.button} onPress={handler}>
      <Text style={styles.text}>{label}</Text>
    </Pressable>
  );
  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <Pressable accessibilityRole="button" style={styles.back} onPress={() => router.replace(activityRoute(kind,'history'))}><Text style={styles.text}>‹ 履歴に戻る</Text></Pressable>
      <Text style={styles.title}>長時間走行のページ詳細</Text>
      <RunDetailSummary summary={summary} />
      <RouteMapEntry id={summary.id} />
      <Text style={styles.title}>走行分析</Text>
      <PaceWorkoutReport key={summary.id} runId={summary.id} lazy />
      {button('実走5分ラップを段階解析', () => void work(async () => {
        const result = await pagedLapAnalysis(source,undefined,profile.distance);
        setAnalysis(result.laps.map((l,i) => `${i+1}: ${(l.distanceMeters/1000).toFixed(2)} km / ${(l.durationMs/60000).toFixed(1)}分`).join('\n'));
      }))}
      {!!analysis && <Text style={styles.text}>{analysis}</Text>}
      <Text style={styles.title}>停止区間・補正情報</Text>
      <Text style={styles.text}>停止イベントは下のデータ情報でページ閲覧できます。大容量記録の補正・削除はこの画面では提供しません。</Text>
      <Text style={styles.title}>データ情報・Export</Text>
      <Text style={styles.text}>
        GPS {summary.pointCount}点。1ページ最大128行 /
        64KiB。原GPSを書き換えません。
      </Text>
      {STREAMS.map((kind) => (
        <Pressable
          testID={`page-${kind}`}
          key={kind}
          disabled={busy || !summary.counts[kind]}
          style={styles.button}
          onPress={() => void work(() => load(kind))}
        >
          <Text style={styles.text}>
            {kind} 先頭ページ（{summary.counts[kind]}行）
          </Text>
        </Pressable>
      ))}
      {page && (
        <>
          <Text style={styles.text}>
            {page.kind} #{page.start}–{page.next - 1}
          </Text>
          {page.next < summary.counts[page.kind] &&
            button(
              "次のページ",
              () => void work(() => load(page.kind, page.next)),
            )}
          <Text style={styles.raw} selectable>
            {JSON.stringify(page.items, null, 2)}
          </Text>
        </>
      )}
      {transfer.available&&button(
        "分割NDJSONをExport（GPS座標を含む）",
        () => void work(() => exportPagedRun(summary.id)),
      )}
      <Text style={styles.text}>
        大容量記録の補正・削除はこの画面では提供しません。地図の全体確認にはWebの段階読み込みを使用してください。
      </Text>
      {busy && <Text style={styles.text}>処理中…</Text>}
      {!!message && <Text style={styles.text}>{message}</Text>}
    </ScrollView>
  );
}
const styles = StyleSheet.create({
  screen: { padding: 24, paddingTop: 60, gap: 16, backgroundColor: "#111418" },
  title: { fontSize: 24, color: "#fff" },
  distance: { fontSize: 44, color: "#E8A975" },
  text: { color: "#d1dcd5", lineHeight: 24 },
  button: { minHeight: 52, padding: 16, borderRadius: 8, backgroundColor: "#304d3c" }, back: { minHeight: 48, justifyContent: 'center', alignSelf: 'flex-start' },
  raw: { fontSize: 11, color: "#bed3c2", lineHeight: 18 },
});
