'use client';
import {useEffect,useRef} from 'react';
import {useCompanyWorkspace} from '@/components/company-workspace';
import {mountReprocessPanel,mountBackupPanel} from '../../public/reprocess-panel.js';
export default function AdminProcessing({backup=false}:{backup?:boolean}){
 const ref=useRef<HTMLElement>(null),workspace=useCompanyWorkspace(),allowed=workspace?.canManageIntegrations===true;
 useEffect(()=>{if(!allowed||!ref.current)return;return backup?mountBackupPanel(ref.current):mountReprocessPanel(ref.current);},[allowed,backup,workspace?.activeCompanyId]);
 if(!allowed)return null;
 return <section ref={ref} className="panel reprocess-panel" aria-label={backup?'Säkerhetskopiering':'Ombearbetning av dokument'}/>;
}
