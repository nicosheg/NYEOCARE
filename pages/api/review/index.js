// pages/api/review/index.js
import pool from'../../../lib/db';import{withOrg}from'../../../lib/apiHelpers';import{detectDuplicates}from'../../../lib/duplicateDetector';import{normalizeName}from'../../../lib/scanValidation';import{normalizePhoneList,primaryPhone}from'../../../lib/phoneUtils';import{resolveIdentities}from'../../../lib/identityResolver';import{isSafeScanPhoneEvidence,isSafeScanNameEvidence}from'../../../lib/scanPhoneEvidence.mjs';import{identityNameKey,findIdentityCandidates}from'../../../lib/aria/peopleMutationEngine';import{resolvePersonIdentityReviewWithoutConflict}from'../../../lib/personIdentityReviewQueue';
const nameOf=x=>String(x?.display_name||[x?.first_name,x?.last_name].filter(Boolean).join(' ')||x?.first_name||'').trim(),phonesOf=x=>normalizePhoneList(x),verified=x=>x?.verified===true||x?.verification_status==='verified'||x?.identity_verification_status==='verified';
function learnedFor(item,rows){const targets=[normalizeName(item.raw_name||''),normalizeName(item.extracted_name||'')].filter(Boolean);return rows.filter(x=>{const v=x.value||{},a=normalizeName(v.observed_name||''),b=normalizeName(v.canonical_name||''),key=String(x.learning_key||'').toLowerCase();return targets.some(t=>t===a||t===b||key.includes(t))}).slice(0,4).map(x=>({scope:x.scope,learning_type:x.learning_type,confidence:Number(x.confidence||0),example_count:Number(x.example_count||1),value:x.value,learning_key:x.learning_key}));}
export default withOrg(async function handler(req,res){if(req.method!=='GET')return res.status(405).json({error:'Method not allowed'});if(req.query?.summary==='1'){try{const r=await pool.query(`SELECT
 ((SELECT COUNT(*) FROM scan_review_items WHERE organization_id=$1 AND status='pending')+
  (SELECT COUNT(*) FROM person_identity_review_items r WHERE r.organization_id=$1 AND r.status='pending' AND (
    r.source='people_edit_identity_review' OR EXISTS(
      SELECT 1 FROM jsonb_array_elements_text(r.candidate_person_ids) candidate_id(id)
      JOIN people p ON p.id=candidate_id.id::uuid AND p.organization_id=r.organization_id
      WHERE COALESCE(p.status,'active')<>'archived'
    )
  ))) AS count,
 (SELECT COUNT(*) FROM person_identity_review_items r WHERE r.organization_id=$1 AND r.status='pending' AND (
    r.source='people_edit_identity_review' OR EXISTS(
      SELECT 1 FROM jsonb_array_elements_text(r.candidate_person_ids) candidate_id(id)
      JOIN people p ON p.id=candidate_id.id::uuid AND p.organization_id=r.organization_id
      WHERE COALESCE(p.status,'active')<>'archived'
    )
  )) AS identity_review_count,
 0 AS attendance_count`,[req.org.id]);res.setHeader('Cache-Control','private,no-store,max-age=0,must-revalidate');return res.status(200).json({pending_count:Number(r.rows[0]?.count)||0,attendance_review_count:Number(r.rows[0]?.attendance_count)||0})}catch(e){return res.status(500).json({error:'Unable to load review summary.'})}}try{const reviews=(await pool.query(`SELECT * FROM scan_review_items WHERE organization_id=$1 AND status='pending' ORDER BY updated_at DESC,created_at DESC`,[req.org.id])).rows;
const identityInputs=reviews.map((x,i)=>{const e=x.evidence?.extracted||{};return{
 row_number:i+1,
 name:x.extracted_name||x.raw_name||'',
 raw_name:x.raw_name||x.extracted_name||'',
 first_name:null,last_name:null,
 phones:Array.isArray(x.extracted_phones)?x.extracted_phones:[],
 rawPhones:Array.isArray(x.raw_phones)?x.raw_phones:[],
 name_evidence:e.name_evidence??null,
 phone_evidence:e.phone_evidence??null,
 pair_evidence:e.pair_evidence??null,
 extraction_review_reasons:Array.isArray(e.extraction_review_reasons)?e.extraction_review_reasons:(Array.isArray(x.review_reasons)?x.review_reasons.filter(r=>!['identity_conflict','identity_needs_decision','possible_existing_person'].includes(String(r))):[])
}});
let liveIdentity=[];
try{liveIdentity=await resolveIdentities(identityInputs,req.org.id,'review-center-refresh',pool)}catch(e){console.warn('[REVIEW] live identity refresh unavailable:',e?.message||e);liveIdentity=[]}
const ids=[...new Set(reviews.map(x=>x.proposed_person_id).filter(Boolean).map(String))],live=ids.length?(await pool.query(`SELECT id,first_name,last_name,display_name,phone,phone_numbers,type,identity_verification_status,metadata FROM people WHERE organization_id=$1 AND status='active' AND id=ANY($2::uuid[])`,[req.org.id,ids])).rows:[],byId=new Map(live.map(x=>[String(x.id),x]));let learning=[];try{const a=await pool.query(`SELECT 'organization' scope,learning_type,learning_key,value,confidence,1 example_count FROM aria_learning WHERE organization_id=$1 AND active=true AND learning_domain='scan' AND learning_context='scan_extraction' ORDER BY confidence DESC,updated_at DESC LIMIT 120`,[req.org.id]);const g=await pool.query(`SELECT 'global' scope,learning_type,learning_key,value,confidence,example_count FROM aria_global_learning WHERE active=true AND learning_type IN('ocr_name_visual_confusion','ocr_phone_digit_confusion') ORDER BY confidence DESC,example_count DESC,updated_at DESC LIMIT 120`);learning=[...a.rows,...g.rows]}catch(e){console.warn('[REVIEW] learning hints unavailable:',e?.message||e)}
const liveByIndex=new Map(liveIdentity.map((d,i)=>[i,d]));
const naturalReason=v=>({multiple_exact_name_owners:'Several existing people share this name, and the scan does not contain enough phone evidence to separate them.',multiple_possible_people:'More than one existing person fits the available evidence closely enough to require your decision.',name_match_but_phone_not_exact:'The name matches an existing person, but the scanned phone is not an exact match.',exact_name_without_phone:'The name matches an existing person, but the scan contains no phone evidence to confirm the identity.',phone_row_linkage_needs_verification:'The phone may match this person, but ARIA could not safely confirm the row ownership.',possible_existing_person:'A possible existing person was found, but the identity evidence is not decisive.',possible_duplicate_candidate:'A possible existing person was found, but the identity evidence is not decisive.'}[String(v)]||null);
const sanitizeReasons=(x,d)=>{const e=x.evidence?.extracted||{},base=Array.isArray(d?.field_review_reasons)&&d.field_review_reasons.length?d.field_review_reasons:(Array.isArray(x.review_reasons)?x.review_reasons:[]);return[...new Set(base.filter(r=>!(r==='phone_missing'&&Array.isArray(x.extracted_phones)&&x.extracted_phones.length)).concat(d?.status==='conflict'?['identity_conflict']:d?.status==='needs_decision'?['identity_needs_decision']:[]))]}; 
const scanItems=reviews.map((x,index)=>{const d=liveByIndex.get(index),freshCandidates=Array.isArray(d?.candidates)?d.candidates.filter(c=>Number(c?.score??0)>=60||Number(c?.name_score??0)>=85||c?.phone_matches?.length).slice(0,6):[];const candidates=(freshCandidates.length?freshCandidates:(Array.isArray(x.candidates)?x.candidates:[])).map(c=>{const liveRow=byId.get(String(c.id));return liveRow?{...c,id:liveRow.id,name:nameOf(liveRow),phone:primaryPhone(liveRow),phones:phonesOf(liveRow),type:liveRow.type,verified:verified(liveRow),verification_status:liveRow.identity_verification_status}:c}).slice(0,6),hints=learnedFor(x,learning),learnedNames=hints.flatMap(h=>{const v=h.value||{};return[v.canonical_name,v.observed_name].filter(Boolean)}).filter((v,i,a)=>a.indexOf(v)===i).slice(0,4),learnedMessage=learnedNames.length?`Learned from earlier corrections: ${learnedNames.join(', ')}. The current register still remains the source of truth.`:null;return{id:`scan:${x.id}`,source_review_id:x.id,kind:'scan_identity_review',name:x.extracted_name||x.raw_name||'Unnamed person',first_name:null,last_name:null,birthday:x.evidence?.extracted?.date_of_birth_evidence==='clear'?x.evidence?.extracted?.birthday||null:null,date_of_birth_raw:x.evidence?.extracted?.date_of_birth_raw||null,date_of_birth_evidence:x.evidence?.extracted?.date_of_birth_evidence||null,phone:(x.extracted_phones||[])[0]||null,phones:Array.isArray(x.extracted_phones)?x.extracted_phones:[],type:'scan_observation',status:x.status,reason:naturalReason(d?.reason)||naturalReason(d?.field_review_reasons?.find?.(r=>naturalReason(r)))||x.reason||'ARIA found evidence that needs your decision.',suggestion:learnedMessage||x.suggestion||'Check the original register and confirm or correct the information.',raw_name:x.raw_name||null,raw_phones:x.raw_phones||[],row_number:x.row_number??null,scan_job_id:x.scan_job_id,candidate_ids:candidates.map(c=>c.id),candidates,review_reasons:sanitizeReasons(x,d),name_suggestions:learnedNames.map(name=>({name,source:'learned'})),name_alternatives:Array.isArray(x.evidence?.extracted?.name_alternatives)?x.evidence.extracted.name_alternatives:[],phone_flags:x.evidence?.extracted?.phone_flags||[],scan_phone_merge_safe:isSafeScanPhoneEvidence(x.evidence?.extracted||{},x.review_reasons||[]),scan_name_merge_safe:isSafeScanNameEvidence(x.evidence?.extracted||{},x.review_reasons||[]),name_evidence:x.evidence?.extracted?.name_evidence??null,phone_evidence:x.evidence?.extracted?.phone_evidence??null,pair_evidence:x.evidence?.extracted?.pair_evidence??null,confidence:x.evidence?.extracted?.confidence??null,name_confidence:x.evidence?.extracted?.name_confidence??null,phone_confidence:x.evidence?.extracted?.phone_confidence??null,pair_confidence:x.evidence?.extracted?.pair_confidence??null,model_confidence:x.evidence?.extracted?.model_confidence??null,row_number_source:x.evidence?.extracted?.row_number_source||'model',learning_hints:hints,created_at:x.created_at,updated_at:x.updated_at,score:Number((d?.confidence??candidates[0]?.score)||0),live_identity_status:d?.status||null,identity_reason:d?.reason||null}});
const identityReviewRows=(await pool.query(
 `SELECT id,client_request_id,payload_hash,source,proposed_payload,candidate_person_ids,match_evidence,created_by,created_at,updated_at
  FROM public.person_identity_review_items
  WHERE organization_id=$1 AND status='pending'
  ORDER BY created_at ASC,id ASC`,
 [req.org.id]
)).rows;
const identityCandidateIds=[...new Set(identityReviewRows.flatMap(row=>Array.isArray(row.candidate_person_ids)?row.candidate_person_ids.map(String):[]))];
const identityCandidateRows=identityCandidateIds.length?(await pool.query(
 `SELECT id,organization_id,first_name,last_name,display_name,phone,phone_numbers,type,status,identity_verification_status,metadata
  FROM people WHERE organization_id=$1 AND id=ANY($2::uuid[])`,
 [req.org.id,identityCandidateIds]
)).rows:[];
const identityCandidateById=new Map(identityCandidateRows.map(row=>[String(row.id),row]));
const identityItems=[];
for(const row of identityReviewRows){
 const proposed=row.proposed_payload&&typeof row.proposed_payload==='object'?row.proposed_payload:{};
 const ids=Array.isArray(row.candidate_person_ids)?row.candidate_person_ids.map(String):[];
 const isPeopleEdit=row.source==='people_edit_identity_review'||proposed.request_context?.kind==='people_edit_identity_review';
 let candidates=ids.map(id=>{
  const liveRow=identityCandidateById.get(id);
  if(!liveRow||String(liveRow.status||'').toLowerCase()==='archived')return null;
  const value=liveRow;
  return {
   ...value,id,
   name:nameOf(value),display_name:nameOf(value),
   phone:primaryPhone(value),phones:phonesOf(value),
   status:value.status||null,type:value.type||'person',
   verified:verified(value),
   verification_status:value.identity_verification_status||value.verification_status||'unverified'
  };
 }).filter(Boolean);
 if(!isPeopleEdit){
  const nameKey=identityNameKey(proposed.display_name||proposed.full_name||[proposed.first_name,proposed.last_name].filter(Boolean).join(' '));
  const seen=new Map();
  for(const candidatePhone of [null,...normalizePhoneList(proposed,{limit:4})]){
   const matches=await findIdentityCandidates(req.org.id,nameKey,candidatePhone,pool);
   for(const match of matches)seen.set(String(match.id),match);
  }
  candidates=[...seen.values()].map(value=>({
   ...value,id:String(value.id),
   name:nameOf(value),display_name:nameOf(value),
   phone:primaryPhone(value),phones:phonesOf(value),
   status:value.status||null,type:value.type||'person',
   verified:verified(value),
   verification_status:value.identity_verification_status||value.verification_status||'unverified'
  }));
  const currentReasons=candidates.map(candidate=>candidate.phone_match?'phone_already_used':candidate.name_match?'same_normalized_name':'similar_name');
  const evidence=row.match_evidence&&typeof row.match_evidence==='object'?row.match_evidence:{};
  const originalMatches=Array.isArray(evidence.original_matches)?evidence.original_matches:(Array.isArray(evidence.matches)?evidence.matches:[]);
  const originalReasons=Array.isArray(evidence.original_review_reasons)?evidence.original_review_reasons:(Array.isArray(evidence.review_reasons)?evidence.review_reasons:[]);
  const currentEvidence={
   ...evidence,
   original_matches:originalMatches,
   original_review_reasons:originalReasons,
   matches:candidates.map(candidate=>({
    id:String(candidate.id),display_name:candidate.name,phone:candidate.phone||null,
    status:candidate.status||null,type:candidate.type||null,
    name_match:candidate.name_match===true,phone_match:candidate.phone_match===true,
    similar_name:candidate.similar_name===true
   })),
   review_reasons:currentReasons,
   current_candidate_count:candidates.length,
   last_revalidated_at:new Date().toISOString()
  };
  if(!candidates.length){
   await resolvePersonIdentityReviewWithoutConflict(pool,{
    organizationId:req.org.id,reviewId:row.id,revalidatedBy:req.user?.id||null,
    matchEvidence:currentEvidence
   });
   continue;
  }
  const refreshedReview=await pool.query(
   `UPDATE public.person_identity_review_items
    SET candidate_person_ids=$3::jsonb,match_evidence=$4::jsonb,updated_at=NOW()
    WHERE id=$1 AND organization_id=$2 AND status='pending'
    RETURNING id`,
   [row.id,req.org.id,JSON.stringify(candidates.map(candidate=>String(candidate.id))),JSON.stringify(currentEvidence)]
  );
  if(!refreshedReview.rows?.length)continue;
 }
 const currentReasons=candidates.map(candidate=>candidate.phone_match?'phone_already_used':candidate.name_match?'same_normalized_name':'similar_name');
 const top=candidates[0];
 identityItems.push({
  id:'identity:'+row.id,source_review_id:row.id,source_request_id:row.client_request_id,
  kind:'person_identity_review',source:row.source||'manual_create',
  identity_state:isPeopleEdit?'edit_requires_decision':'needs_identity_decision',
  proposed_person:proposed,
  name:String(proposed.display_name||proposed.full_name||[proposed.first_name,proposed.last_name].filter(Boolean).join(' ')||'Unnamed person'),
  first_name:proposed.first_name||'',last_name:proposed.last_name||'',
  phone:proposed.phone||null,phone_numbers:Array.isArray(proposed.phone_numbers)?proposed.phone_numbers:[],
  phones:phonesOf(proposed),email:proposed.email||null,birthday:proposed.birthday||null,
  type:proposed.type||'visitor',status:row.status||'pending',
  reason:isPeopleEdit
   ?'An edit to an existing person needs an explicit identity decision. The original record has not been changed.'
   :row.match_evidence?.code==='DUPLICATE_IDENTITY_NOT_DISTINCT'
    ?'The proposed name and phone match an existing record. Confirm whether this is the same person or a genuinely separate person.'
    :'A possible current identity match was found before this person was created. The new record has not been created yet.',
  suggestion:isPeopleEdit
   ?'Compare the proposed edit with the original person and current matches. Merge only when they are the same person; otherwise save the edit and keep both people.'
   :'Compare the proposed details with current existing records, then explicitly merge or keep the person separate.',
  source_person_id:isPeopleEdit?String(proposed.request_context?.target_person_id||''):null,
  review_reasons:currentReasons,duplicate_evidence:currentReasons,
  candidates,score:Number(row.match_evidence?.score||top?.score||0),
  created_at:row.created_at,updated_at:row.updated_at
 });
}
let groups=[],audit={people_count:0,verified_count:0,unverified_count:0,detector_version:null};try{const d=await detectDuplicates(req.org.id);audit={people_count:d.people_count||0,verified_count:d.verified_count||0,unverified_count:d.unverified_count||0,detector_version:d.detector_version||null};groups=(d.groups||[]).map(g=>{const ordered=[...g.members].sort((a,b)=>Number(b.verified)-Number(a.verified)||String(a.name).localeCompare(String(b.name))),anchor=ordered[0],candidates=g.members.map(m=>({id:m.id,name:m.name,phone:m.phone||null,phones:phonesOf(m),type:m.type||'person',score:g.score,verified:m.verified,verification_status:m.verification_status||'unverified'}));return{id:`db:${g.id}`,kind:'database_duplicate',name:ordered.length>1?`${anchor.name} · ${ordered.slice(1).map(x=>x.name).join(' · ')}`:anchor.name,first_name:anchor.name,last_name:'',phone:anchor.phone||null,phones:phonesOf(anchor),type:'person',status:g.status,reason:g.reason||'These active records share enough identity evidence to require a duplicate check.',suggestion:'Compare the records. Merge only when the evidence belongs to one person; otherwise keep them separate.',score:g.score,candidates,verified_ids:g.members.filter(m=>m.verified).map(m=>m.id),group:g.members,duplicate_evidence:Array.isArray(g.evidence)?g.evidence:[],detector_version:audit.detector_version,created_at:null,updated_at:null}})}catch(err){console.warn('[REVIEW] duplicate detector skipped:',err.message)}
const merged=[...scanItems,...identityItems,...groups].sort((a,b)=>Number(b.score||0)-Number(a.score||0));return res.status(200).json({items:merged,total:merged.length,pending_count:scanItems.length+identityItems.length+groups.length,scan_pending_count:scanItems.length,identity_review_count:identityItems.length,attendance_review_count:0,database_duplicate_count:groups.length,people_count:audit.people_count,verified_count:audit.verified_count,unverified_count:audit.unverified_count,detector_version:audit.detector_version});}catch(err){console.error('[REVIEW] List error:',err);return res.status(500).json({error:'Review Center could not load.'})}});
