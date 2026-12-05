import { ActivityRouteMap } from '@/components/activity-route-map';
import {activityRoute,useActivityRuntime} from '@/components/activity-runtime';
import {router} from 'expo-router';
import {useCallback} from 'react';
export default function RunMap() {
 const {mapSettings,repository,kind}=useActivityRuntime();
 const back=useCallback((id:string)=>router.replace(activityRoute(kind,'run-detail',{id})),[kind]);
 return <ActivityRouteMap loadEnabled={mapSettings.get} source={repository.pagedSource} onBack={kind==='running'?undefined:back} />;
}
