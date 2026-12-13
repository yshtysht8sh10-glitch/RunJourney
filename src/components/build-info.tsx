import * as Application from 'expo-application';
import Constants from 'expo-constants';
import { StyleSheet, Text, View } from 'react-native';

/** Installed Native identity is authoritative; config metadata never supplies a version. */
export function BuildInfo() {
  const id = Application.applicationId;
  const build = id === 'app.runjourney.mobile.test' ? 'Test'
    : id === 'app.runjourney.mobile' ? 'Production'
    : id === 'app.runjourney.mobile.debug' ? 'Development'
    : id === 'app.runjourney.mobile.pace' ? 'Pace' : 'Unknown';
  const version = Application.nativeApplicationVersion || 'unknown';
  const code = Application.nativeBuildVersion || 'unknown';
  const rawHash = Constants.expoConfig?.extra?.buildGitHash;
  const candidate = typeof rawHash === 'string' ? rawHash.split('+')[0] : '';
  const hash = /^[0-9a-f]{7,40}$/i.test(candidate) ? candidate : 'unknown';
  const buildId = Constants.expoConfig?.extra?.buildId;
  const features = Constants.expoConfig?.extra?.buildFeatures;
  const configuration = [features?.sensorDiagnostics === true && 'センサー診断',
    features?.marker === true && 'マーカー', features?.paceIsolated === true && 'PACE分離'].filter(Boolean).join(' / ');
  return <View testID="build-info" style={styles.container}>
    <Text testID="build-identity" style={styles.title}>RunJourney {build} v{code}</Text>
    <Text testID="build-app-version" style={styles.text}>App {version}</Text>
    <Text testID="build-git" style={styles.text}>Git: {hash}</Text>
    {!!configuration && <Text testID="build-features" style={styles.text}>構成: {configuration}</Text>}
    {typeof buildId === 'string' && buildId !== 'local' && <Text style={styles.text}>EAS: {buildId.slice(0, 8)}</Text>}
  </View>;
}
const styles = StyleSheet.create({
  container: { marginTop: 4, gap: 2 },
  title: { color: '#F5F2EB', fontSize: 14, fontWeight: '600' },
  text: { color: '#93979C', fontSize: 12, fontVariant: ['tabular-nums'] },
});
