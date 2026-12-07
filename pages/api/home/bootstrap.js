// pages/api/home/bootstrap.js
import pool from '../../../lib/db';
import {withOrg} from '../../../lib/apiHelpers';
import {getDirectorBriefing} from '../../../lib/aria/directorEngine';
import {ARIA_DIRECTOR_VERSION} from '../../../lib/aria/director';
import {getDailyQueue} from '../../../lib/dailyQueue';
import {isRetiredWelcomeProjection} from '../../../lib/aria/queueVisibility';

const priority=v=>({critical:100,high:80,medium:55,low:25}[String(v||'').toLowerCase()]||10);
const proactiveLabels={recognition:'RECOGNITION',belonging:'BELONGING',serve_discovery:'CONTRIBUTION'};
const proactiveActions={recognition:'Review recognition',belonging:'Review belonging opportunity',serve_discovery:'Review contribution opportunity'};
const personName=x=>[x.first_name,x.last_name].filter(Boolean).join(' ').replace(/^(sis|sister|bro|brother|mrs|mr|miss|ms|pastor|past|pst|dr|rev|elder|deacon|deaconess)\s+/i,'').trim();
const cleanType=v=>String(v||'').replace(/_/g,' ').replace(/\s+/g,' ').trim().toUpperCase();
const identityNameKey=v=>String(v||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim().replace(/\s+/g,' ');
function consolidateDuplicateWelcomeItems(items,candidateItems=items){
 const byName=new Map();
 for(const item of candidateItems){
  if(item?.metadata?.kind!=='new_person_welcome'||!item.person_id)continue;
  const key=identityNameKey(item.title);
  if(!key)continue;
  const group=byName.get(key)||[];
  group.push(item);byName.set(key,group);
 }
 const groupedIds=new Set(),notices=[];
 for(const group of byName.values()){
  const people=new Map(group.map(item=>[String(item.person_id),item]));
  if(people.size<2)continue;
  const records=[...people.values()];
  const ids=records.map(item=>String(item.person_id)).sort();
  ids.forEach(id=>groupedIds.add(id));
  const name=records[0].title||'These people';
  const hasMissingPhone=records.some(item=>!item.has_contact_number);
  notices.push({
   id:'identity-review:'+ids.join(':'),
   task_kind:'identity_review',
   category:'identity',
   source_id:'',
   person_id:null,
   priority:95,
   title:'Possible duplicate · '+name,
   label:'POSSIBLE DUPLICATE',
   message:'There are '+records.length+' active records with the same name.'+(hasMissingPhone?' At least one record has no phone number.':'')+' NYEOCARE has not merged them because the name alone cannot prove they are the same person.',
   suggestion:'Open Review Center → Duplicates to compare the records. Merge only if they belong to the same person; otherwise keep them separate.',
   action:{type:'review',label:'Compare records'},
   metadata:{kind:'possible_duplicate_identity',person_ids:ids,record_count:records.length},
   created_at:records.map(item=>item.created_at).filter(Boolean).sort()[0]||null
  });
 }
 return [...items.filter(item=>!(item?.metadata?.kind==='new_person_welcome'&&groupedIds.has(String(item.person_id)))),...notices]
  .sort((a,b)=>Number(b.priority||0)-Number(a.priority||0)||new Date(a.created_at||0)-new Date(b.created_at||0));
}

export default withOrg(async function handler(req,res){
 if(req.method!=='GET')return res.status(405).json({error:'Method not allowed'});
 res.setHeader('Cache-Control','private,no-store,max-age=0,must-revalidate');
 res.setHeader('Pragma','no-cache');
 const orgId=req.org.id;

 try{
  const[base,directorData,dailyQueue]=await Promise.all([
    pool.query(`SELECT
     name,aria_instructions,settings,
     (SELECT COUNT(*)::int FROM people WHERE organization_id=$1 AND COALESCE(status,'active')='active') people_count,
     ((SELECT COUNT(*)::int FROM scan_review_items WHERE organization_id=$1 AND status='pending')+(SELECT COUNT(*)::int FROM public.person_identity_review_items ir
      WHERE ir.organization_id=$1 AND ir.status='pending'
        AND (ir.source='people_edit_identity_review' OR EXISTS(
          SELECT 1
          FROM jsonb_array_elements_text(ir.candidate_person_ids) AS candidate_id(id)
          JOIN people p ON p.id=candidate_id.id::uuid AND p.organization_id=ir.organization_id
          WHERE COALESCE(p.status,'active')<>'archived'
        )))) review_count,
     (SELECT COUNT(*)::int FROM public.person_identity_review_items ir
      WHERE ir.organization_id=$1 AND ir.status='pending'
        AND (ir.source='people_edit_identity_review' OR EXISTS(
          SELECT 1
          FROM jsonb_array_elements_text(ir.candidate_person_ids) AS candidate_id(id)
          JOIN people p ON p.id=candidate_id.id::uuid AND p.organization_id=ir.organization_id
          WHERE COALESCE(p.status,'active')<>'archived'
        ))) identity_review_count,
     (SELECT row_to_json(s) FROM(
       SELECT id,name,status,started_by,started_at,closed_at,aria_processing_status,
         aria_processing_attempts,aria_processing_started_at,aria_processing_completed_at,aria_processing_error,
         aria_processing_stage,aria_processing_progress,aria_processing_processed,aria_processing_total
       FROM sessions
       WHERE organization_id=$1 AND status='active'
       ORDER BY started_at DESC
       LIMIT 1
     )s) latest_session,
     (SELECT row_to_json(b) FROM(
       SELECT id,name,status,closed_at,aria_processing_status,aria_processing_attempts,
         aria_processing_started_at,aria_processing_completed_at,aria_processing_error,
         aria_processing_stage,aria_processing_progress,aria_processing_processed,aria_processing_total
       FROM sessions
       WHERE organization_id=$1 AND status='closed'
         AND aria_processing_status IN('pending','processing','needs_attention')
       ORDER BY closed_at DESC
       LIMIT 1
     )b) latest_background_session,
     (SELECT row_to_json(c) FROM(
       SELECT id,name,status,closed_at,aria_processing_status
       FROM sessions
       WHERE organization_id=$1 AND status='closed' AND aria_processing_status='completed'
       ORDER BY closed_at DESC LIMIT 1
     )c) latest_completed_session
   FROM organizations WHERE id=$1 LIMIT 1`,[orgId]),
   getDirectorBriefing(orgId,{limit:8}).catch(error=>{
     console.error('[ARIA] Director briefing degraded on Home bootstrap:',error);
     return null;
   }),
   getDailyQueue(orgId,req.user.id).catch(error=>{
     console.error('[ARIA] Daily queue degraded on Home bootstrap:',error);
     return{today:null,items:[],later_count:0,open_count:0,operators:[],timeZone:'Africa/Lagos'};
   })
  ]);

  const queueItems=(dailyQueue.items||[]).map(row=>({
    ...(row.payload||{}),
    id:(row.payload&&row.payload.id)||String(row.source_id||row.id),
    source_id:String(row.source_id||''),
    queue_item_id:String(row.id||''),
    task_kind:String(row.task_kind||row.payload?.task_kind||'action'),
    queue_date:row.queue_date,
    defer_count:Number(row.defer_count)||0,
    assigned_user_id:row.assigned_user_id||null
  })).filter(item=>item.title||item.message);
  const canonicalQueueItems=queueItems.filter(item=>!isRetiredWelcomeProjection(item));
  const canonicalCandidates=(dailyQueue.candidateItems||queueItems).filter(item=>!isRetiredWelcomeProjection(item));
  const visibleQueueItems=consolidateDuplicateWelcomeItems(canonicalQueueItems,canonicalCandidates);
  // Required first-visit outcomes must never be hidden behind the ordinary five-item cap.
  const requiredFollowUpItems=visibleQueueItems.filter(item=>item.task_kind==='follow_up'&&item.metadata?.first_visit_required===true);
  const nonRequiredQueueItems=visibleQueueItems.filter(item=>!(item.task_kind==='follow_up'&&item.metadata?.first_visit_required===true));
  const top=[...requiredFollowUpItems,...nonRequiredQueueItems.slice(0,Math.max(0,5-requiredFollowUpItems.length))];
  const requiredFollowUpCount=Number(dailyQueue.requiredFollowUpCount)||requiredFollowUpItems.length;
  const capacityExceeded=Number(dailyQueue.capacityExceeded)||0;

  const org=base.rows[0]||{},settings=org.settings||{},
    vocabulary=settings?.aria?.vocabulary||{person:'people',members:'members',leaders:'leaders',care:'care',prayer:'prayer'},
    now=new Date(),date=now.toISOString().slice(0,10),count=visibleQueueItems.length,s=org.latest_session||null,c=org.latest_completed_session||null;
  const championId=String(settings?.adoption?.operator_champion_user_id||'');
  const operatorChampion=championId?(await pool.query(
    `SELECT id::text id,name FROM users WHERE id::text=$1 AND organization_id=$2 AND active=true AND role='user' LIMIT 1`,
    [championId,orgId]
  )).rows[0]||null:null;

  const director={...directorData,legacy_version:ARIA_DIRECTOR_VERSION,pending_scan_reviews:Number(org.review_count)||0,latest_session:s?{id:s.id,name:s.name,status:s.status,aria_processing_status:s.aria_processing_status,aria_processing_error:s.aria_processing_error}:null,latest_completed_session:c?{id:c.id,name:c.name,closed_at:c.closed_at}:null};

  return res.status(200).json({
    date,generatedAt:now.toISOString(),director,
    operator:{id:String(req.user.id),name:req.user.name||'Operator',role:req.user.role},
    operator_champion:operatorChampion,
    organization:{id:orgId,name:org.name||'your organization',instructions:org.aria_instructions||'',vocabulary},
    attendance:s?{
      active:true,recoverable:false,
      session_id:s.id,name:s.name,status:s.status,started_by:s.started_by,started_at:s.started_at,closed_at:null,
      processing_status:s.aria_processing_status,processing_attempts:Number(s.aria_processing_attempts)||0,
      processing_started_at:s.aria_processing_started_at,processing_completed_at:s.aria_processing_completed_at,
      processing_error:s.aria_processing_error,processing_stage:s.aria_processing_stage||'idle',
      processing_progress:Number(s.aria_processing_progress)||0,
      processing_processed:Number(s.aria_processing_processed)||0,
      processing_total:Number(s.aria_processing_total)||0
    }:{active:false,recoverable:false},
    aria_processing:org.latest_background_session?{
      session_id:org.latest_background_session.id,
      name:org.latest_background_session.name,
      status:org.latest_background_session.status,
      processing_status:org.latest_background_session.aria_processing_status,
      processing_stage:org.latest_background_session.aria_processing_stage,
      progress:Number(org.latest_background_session.aria_processing_progress)||0,
      processed:Number(org.latest_background_session.aria_processing_processed)||0,
      total:Number(org.latest_background_session.aria_processing_total)||0,
      started_at:org.latest_background_session.aria_processing_started_at,
      completed_at:org.latest_background_session.aria_processing_completed_at
    }:null,
    notification:{hasSomething:directorData?.primary_focus?.priority!=='low'||count>0,text:directorData?.primary_focus?.title||'ARIA is keeping watch today.',count},
    director_status:directorData?'live':'degraded',
    briefing:{headline:[directorData?.primary_focus?.title,directorData?.primary_focus?.summary].filter(Boolean).join(' — ')||'ARIA is keeping watch today.',items:top,director:directorData,requiredFollowUpCount,capacityExceeded,capacityPerOperator:dailyQueue.capacityPerOperator||5},
    categories:{
      scan:top.filter(x=>x.task_kind==='scan_review'),
      follow_up:top.filter(x=>x.task_kind==='follow_up'),
      care:top.filter(x=>x.task_kind==='action')
    },
    peopleCount:Number(org.people_count)||0,reviewCount:Number(org.review_count)||0,
    queue:{todayCount:count,laterCount:Number(dailyQueue.later_count)||0,items:top,requiredFollowUpCount,capacityExceeded,capacityPerOperator:dailyQueue.capacityPerOperator||5},
    nextRefresh:date+'T23:59:59.999'
  });
 }catch(err){
  console.error('[ARIA] Home bootstrap error:',err);
  return res.status(500).json({error:'Unable to load NYEOCARE.'});
 }
});
