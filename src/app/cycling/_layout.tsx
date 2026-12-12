import { Redirect, Tabs } from 'expo-router';
import { TopReturn } from '@/components/top-return';
import { useActivityEnvironment } from '@/components/activity-environment';
import {ActivityRuntimeProvider} from '@/components/activity-runtime';
import {CYCLING_UI_RUNTIME} from '@/services/cycling-ui-runtime';
import {useMemo} from 'react';
export default function CyclingLayout() {
  const { settings, owner,refresh } = useActivityEnvironment();
  const runtime=useMemo(()=>({...CYCLING_UI_RUNTIME,afterChange:refresh,blocked:!!owner}),[refresh,owner]);
  if (!settings.assistantEnabled && owner?.purpose !== 'cycling') return <Redirect href={'/top/settings'} />;
  return <ActivityRuntimeProvider value={runtime}><Tabs screenOptions={{ headerShown: true, header: () => <TopReturn />, tabBarStyle: { backgroundColor: '#111418' },
    tabBarActiveTintColor: '#E85D2A', tabBarInactiveTintColor: '#BFC5CC' }}>
    <Tabs.Screen name="index" options={{ title: '計測' }} /><Tabs.Screen name="history" options={{ title: '履歴' }} />
    <Tabs.Screen name="settings" options={{ title: '設定' }} /><Tabs.Screen name="detail" options={{ href: null }} />
    <Tabs.Screen name="history-groups" options={{href:null}}/>
    <Tabs.Screen name="history-group-detail" options={{href:null}}/>
    <Tabs.Screen name="run-recovery" options={{href:null}}/>
    <Tabs.Screen name="trash" options={{href:null}}/>
    <Tabs.Screen name="diagnostics" options={{href:null}}/>
    <Tabs.Screen name="sensor-diagnostics" options={{href:null}}/>
    <Tabs.Screen name="marker-poc" options={{href:null}}/>
    <Tabs.Screen name="data-transfer" options={{href:null}}/>
    <Tabs.Screen name="map" options={{ href: null }} /><Tabs.Screen name="run-summary" options={{href:null}}/>
  </Tabs></ActivityRuntimeProvider>;
}
