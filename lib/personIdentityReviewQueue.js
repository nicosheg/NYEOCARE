import crypto from 'node:crypto';
import { hashPersonCreatePayload } from './peopleCreateIdempotency';

const UUID_RE=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function stableIdentityReviewRequestId(value){
  const hex=crypto.createHash('sha256').update(String(value||'')).digest('hex').slice(0,32).split('');
  hex[12]='5';
  hex[16]='89ab'[parseInt(hex[16],16)%4];
  const h=hex.join('');
  return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);
}

export function personIdentityPayloadHash(payload){
  return hashPersonCreatePayload({
    first_name:payload?.first_name,
    last_name:payload?.last_name,
    display_name:payload?.display_name||payload?.full_name,
    phone:payload?.phone||null,
    email:payload?.email||null,
    type:payload?.type||'visitor',
    birthday:payload?.birthday||null
  });
}

function candidateSnapshot(candidate){
  const name=String(candidate?.display_name||candidate?.name||[candidate?.first_name,candidate?.last_name].filter(Boolean).join(' ')||'Unnamed person');
  return {
    id:String(candidate?.id||''),
    display_name:name,
    first_name:String(candidate?.first_name||''),
    last_name:String(candidate?.last_name||''),
    phone:candidate?.phone||null,
    phones:Array.isArray(candidate?.phones)?candidate.phones:[],
    type:candidate?.type||null,
    status:candidate?.status||null,
    name_match:candidate?.name_match===true,
    phone_match:candidate?.phone_match===true,
    similar_name:candidate?.similar_name===true,
    name_score:Number(candidate?.name_score||0),
    phone_score:Number(candidate?.phone_score||0)
  };
}

export async function persistPersonIdentityReview(db,{
  organizationId,actorId,clientRequestId,payloadHash,proposedPayload,candidates=[],
  evidence={},source='manual_create'
}){
  const requestId=UUID_RE.test(String(clientRequestId||''))?String(clientRequestId):stableIdentityReviewRequestId(clientRequestId);
  const candidateRows=(Array.isArray(candidates)?candidates:[]).map(candidateSnapshot).filter(x=>x.id);
  const proposed=proposedPayload&&typeof proposedPayload==='object'?proposedPayload:{};
  const hash=String(payloadHash||personIdentityPayloadHash(proposed));
  const result=await db.query(
    `INSERT INTO public.person_identity_review_items
      (organization_id,client_request_id,payload_hash,request_payload_hash,source,proposed_payload,candidate_person_ids,match_evidence,created_by)
     VALUES($1,$2,$3,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,$8)
     ON CONFLICT(organization_id,client_request_id) DO UPDATE SET
       proposed_payload=EXCLUDED.proposed_payload,
       payload_hash=EXCLUDED.payload_hash,
       candidate_person_ids=EXCLUDED.candidate_person_ids,
       match_evidence=EXCLUDED.match_evidence,
       status='pending',
       decision=NULL,
       resolved_by=NULL,
       resolved_person_id=NULL,
       resolved_at=NULL,
       updated_at=NOW()
     WHERE (
       person_identity_review_items.status='pending'
       AND person_identity_review_items.payload_hash=EXCLUDED.payload_hash
     ) OR (
       person_identity_review_items.status='resolved'
       AND person_identity_review_items.resolved_person_id IS NULL
       AND person_identity_review_items.decision->>'action'='no_current_identity_conflict'
       AND person_identity_review_items.request_payload_hash=EXCLUDED.request_payload_hash
     )
     RETURNING id,status,payload_hash,candidate_person_ids,proposed_payload,match_evidence,created_at,updated_at`,
    [organizationId,requestId,hash,source,JSON.stringify(proposed),JSON.stringify(candidateRows.map(x=>x.id)),
     JSON.stringify({...evidence,matches:candidateRows}),actorId||null]
  );
  if(result.rows?.[0])return result.rows[0];
  const existing=(await db.query(
    `SELECT id,status,payload_hash,request_payload_hash,decision,candidate_person_ids,proposed_payload,match_evidence,created_at,updated_at
     FROM public.person_identity_review_items
     WHERE organization_id=$1 AND client_request_id=$2 LIMIT 1`,
    [organizationId,requestId]
  )).rows[0];
  if(existing){
    if(existing.status==='pending'&&existing.payload_hash!==hash){
      throw Object.assign(new Error('This identity review is being edited in Review Center. Open that pending review before changing these details again.'),{
        status:409,code:'PERSON_IDENTITY_REVIEW_IN_PROGRESS',review_id:existing.id
      });
    }
    if(existing.status==='resolved'&&existing.decision?.action==='no_current_identity_conflict'&&existing.request_payload_hash!==hash){
      throw Object.assign(new Error('This creation request was already used for different details. Start a new People creation request instead of reusing its request ID.'),{
        status:409,code:'PERSON_CREATE_REQUEST_ID_REUSED'
      });
    }
    return existing;
  }
  throw Object.assign(new Error('NYEOCARE could not persist this identity review.'),{status:500,code:'PERSON_IDENTITY_REVIEW_PERSIST_FAILED'});
}

export async function resolvePersonIdentityReviewByRequest(db,{
  organizationId,clientRequestId,payloadHash,actorId,personId,action,metadata={}
}){
  if(!clientRequestId)return null;
  const requestId=UUID_RE.test(String(clientRequestId))?String(clientRequestId):stableIdentityReviewRequestId(clientRequestId);
  const result=await db.query(
    `UPDATE public.person_identity_review_items
     SET status='resolved',decision=$4::jsonb,resolved_by=$5,resolved_person_id=$6,resolved_at=NOW(),updated_at=NOW()
     WHERE organization_id=$1 AND client_request_id=$2 AND status='pending'
       AND (
         payload_hash=$3 OR
         ($4::jsonb->>'action'='no_current_identity_conflict' AND request_payload_hash=$3)
       )
     RETURNING id,status`,
    [organizationId,requestId,payloadHash,JSON.stringify({action,actor_id:actorId,person_id:personId,...metadata}),actorId||null,personId||null]
  );
  return result.rows?.[0]||null;
}

export async function resolvePersonIdentityReviewWithoutConflict(db,{
  organizationId,reviewId,revalidatedBy=null,matchEvidence={}
}){
  if(!organizationId||!reviewId)return null;
  const result=await db.query(
    `UPDATE public.person_identity_review_items
     SET status='resolved',
         decision=jsonb_build_object(
           'action','no_current_identity_conflict',
           'source','system_revalidation',
           'reason','no_eligible_candidates',
           'revalidated_by',$3::uuid,
           'revalidated_at',NOW(),
           'previous_candidate_person_ids',candidate_person_ids
         ),
         candidate_person_ids='[]'::jsonb,
         match_evidence=COALESCE(match_evidence,'{}'::jsonb)||$4::jsonb,
         resolved_by=NULL,
         resolved_person_id=NULL,
         resolved_at=NOW(),
         updated_at=NOW()
     WHERE id=$1 AND organization_id=$2
       AND status='pending'
       AND source<>'people_edit_identity_review'
     RETURNING id,status,decision,resolved_at`,
    [String(reviewId),organizationId,revalidatedBy||null,JSON.stringify(matchEvidence||{})]
  );
  return result.rows?.[0]||null;
}

export function normalizeIdentityReviewCandidates(candidates){
  return (Array.isArray(candidates)?candidates:[]).map(candidateSnapshot).filter(x=>x.id);
}
