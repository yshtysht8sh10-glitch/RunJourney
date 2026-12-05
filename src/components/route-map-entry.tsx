import { useCallback, useState } from 'react';
import { Pressable, Text } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import {activityRoute,useActivityRuntime} from '@/components/activity-runtime';
export function RouteMapEntry({id}:{id:string}) {
  const {kind,mapSettings:RouteMapSettings}=useActivityRuntime();
  const [enabled,setEnabled]=useState(false);
  const [failed,setFailed]=useState(false);
  useFocusEffect(useCallback(()=>{let active=true;void RouteMapSettings.get().then(value=>{if(active){setEnabled(value);setFailed(false);}}).catch(()=>{if(active){setEnabled(false);setFailed(true);}});return()=>{active=false;};},[RouteMapSettings]));
  if(kind==='cycling'&&failed)return <Text style={{color:'#FFB398'}}>地図設定を確認できません。元データは保持しています。</Text>;
  return enabled?<Pressable testID="open-route-map" accessibilityRole="button" style={{minHeight:48,padding:14,borderWidth:1,borderColor:'#607D72',borderRadius:10}} onPress={()=>router.push(activityRoute(kind,'run-map',{id}))}><Text style={{color:'#F5F2EB',fontSize:16}}>地図・軌跡を見る</Text></Pressable>:kind==='cycling'?<Text style={{color:'#A6A7A9'}}>地図・軌跡は設定でOFFです。</Text>:null;
}
