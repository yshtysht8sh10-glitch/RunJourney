import { useCallback, useState } from 'react';
import { Pressable, Text } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import {activityRoute,useActivityRuntime} from '@/components/activity-runtime';
export function RouteMapEntry({id}:{id:string}) {
  const {kind,mapSettings:RouteMapSettings}=useActivityRuntime();
  const [enabled,setEnabled]=useState(false);
  useFocusEffect(useCallback(()=>{let active=true;void RouteMapSettings.get().then(value=>{if(active)setEnabled(value);}).catch(()=>{if(active)setEnabled(false);});return()=>{active=false;};},[RouteMapSettings]));
  return enabled?<Pressable testID="open-route-map" accessibilityRole="button" style={{minHeight:48,padding:14,borderWidth:1,borderColor:'#607D72',borderRadius:10}} onPress={()=>router.push(activityRoute(kind,'run-map',{id}))}><Text style={{color:'#F5F2EB',fontSize:16}}>地図・軌跡を見る</Text></Pressable>:kind==='cycling'?<Text style={{color:'#A6A7A9'}}>地図・軌跡は設定でOFFです。</Text>:null;
}
