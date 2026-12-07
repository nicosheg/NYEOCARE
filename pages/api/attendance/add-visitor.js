// pages/api/attendance/add-visitor.js
// Adds only a Visitor while the authenticated operator is participating in an active session.
// request_id makes retries safe when a weak connection loses the response after commit.
import pool from '../../../lib/db';
import { withOrg } from '../../../lib/apiHelpers';
import { isOrganizationOperator, ensureActiveAttendanceSessionMember } from '../../../lib/attendance/access';
import { normalizePhone } from '../../../lib/phoneUtils';
import { normalizeDisplayName } from '../../../lib/scanValidation';
import { emitAriaEvent } from '../../../lib/aria/eventEmitter';
import { directAriaEvent } from '../../../lib/aria/director';
import { persistPersonIdentityReview, resolvePersonIdentityReviewByRequest, stableIdentityReviewRequestId, personIdentityPayloadHash } from '../../../lib/personIdentityReviewQueue';
import { identityNameKey, findIdentityCandidates, recordIdentityReview } from '../../../lib/aria/peopleMutationEngine';

const UUID_RE=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const REQUEST_ID_RE=/^[A-Za-z0-9_-]{20,80}$/;

export default withOrg(async function handler(req,res){
  if(req.method!=='POST'){
    res.setHeader('Allow','POST');
    return res.status(405).json({error:'Method not allowed'});
  }
  if (!isOrganizationOperator(req.user?.role)) {
    return res.status(403).json({ error: 'Only authorized organization operators can add people during attendance.' });
  }

  const sessionId=String(req.body?.session_id||'').trim();
  const requestId=String(req.body?.request_id||'').trim();
  const rawName=String(req.body?.full_name||'').trim();
  const rawPhone=String(req.body?.phone||'').trim();
  const contactConsent=req.body?.contact_consent===true;
  const identityReview=req.body?.identity_review&&typeof req.body.identity_review==='object'?req.body.identity_review:null;

  if(!UUID_RE.test(sessionId))return res.status(400).json({error:'A valid active attendance session is required.'});
  if(!REQUEST_ID_RE.test(requestId))return res.status(400).json({error:'A valid visitor request ID is required.'});
  if(!rawName||rawName.length>180)return res.status(400).json({error:'Enter a visitor name of no more than 180 characters.'});
  const normalizedName=normalizeDisplayName(rawName);
  const nameParts=String(normalizedName.core||'').split(/\s+/).filter(Boolean);
  const firstName=nameParts.shift()||'';
  const lastName=nameParts.join(' ');
  if(!firstName||firstName.length>150||lastName.length>150)return res.status(400).json({error:'Please enter a readable visitor name.'});

  const phone=normalizePhone(rawPhone);
  if(rawPhone&&!phone)return res.status(400).json({error:'That phone number could not be validated. Correct it or leave the phone field empty.'});
  if(phone&&!contactConsent)return res.status(400).json({error:'Please confirm that the visitor agreed to the church keeping this phone number for follow-up.'});

  const orgId=req.org.id,userId=req.user.id,client=await pool.connect();
  let person=null,alreadyCreated=false,effectiveSessionId=sessionId;
  try{
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',['people-bulk-create:'+orgId]);
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',['attendance-add-visitor:'+orgId+':'+userId+':'+requestId]);

    // This lookup deliberately precedes session validation. A retry after the
    // original commit must return the same person even if the service was closed
    // before the phone could receive the first response.
    const durableRequestKey=`attendance-create:${orgId}:${userId}:${requestId}`;
    const durableRequestId=stableIdentityReviewRequestId(durableRequestKey);
    const proposal={
      first_name:firstName,last_name:lastName,display_name:normalizedName.display||rawName,full_name:normalizedName.display||rawName,
      phone:phone||null,phone_numbers:phone?[{raw:rawPhone,normalized:phone,source:'attendance_add_visitor',index:1}]:[],
      email:null,birthday:null,type:'visitor',
      request_context:{kind:'attendance_add_visitor',request_id:requestId,session_id:sessionId,contact_consent:contactConsent}
    };
    const proposalHash=personIdentityPayloadHash(proposal);
    const pendingReview=(await client.query(
      `SELECT id,payload_hash,request_payload_hash FROM public.person_identity_review_items
       WHERE organization_id=$1 AND client_request_id=$2 AND status='pending' LIMIT 1 FOR UPDATE`,
      [orgId,durableRequestId]
    )).rows[0];
    if(pendingReview&&pendingReview.request_payload_hash!==proposalHash){
      await client.query('ROLLBACK');
      return res.status(409).json({
        error:'This visitor request ID was already used for different details. Start a new visitor entry.',
        code:'PERSON_CREATE_REQUEST_ID_REUSED',review_id:pendingReview.id,request_id:req.nyeoRequestId||null
      });
    }
    const priorRequest=(await client.query(
      `SELECT r.payload_hash,r.person_id,p.id,p.first_name,p.last_name,p.display_name,p.phone,p.phone_numbers,p.type,p.status,p.created_at,p.metadata
       FROM public.person_create_requests r
       JOIN public.people p ON p.id=r.person_id AND p.organization_id=r.organization_id
       WHERE r.organization_id=$1 AND r.client_request_id=$2
       LIMIT 1 FOR UPDATE OF r,p`,
      [orgId,durableRequestId]
    )).rows[0];
    if(priorRequest&&priorRequest.payload_hash!==proposalHash){
      await client.query('ROLLBACK');
      return res.status(409).json({error:'This visitor request was already resolved with different reviewed details. Search People and continue from the existing record.',code:'PERSON_CREATE_REQUEST_ID_REUSED',request_id:req.nyeoRequestId||null});
    }
    const prior=priorRequest?null:(await client.query(
      `SELECT id,first_name,last_name,display_name,phone,phone_numbers,type,status,created_at,metadata
       FROM people
       WHERE organization_id=$1 AND created_by=$3
         AND metadata->>'attendance_add_visitor_request_id'=$2
       LIMIT 1 FOR UPDATE`,
      [orgId,requestId,userId]
    )).rows[0];

    if(priorRequest){
      person=priorRequest;
      alreadyCreated=true;
      effectiveSessionId=sessionId;
    }else if(prior){
      person=prior;
      alreadyCreated=true;
      effectiveSessionId=String(prior.metadata?.attendance_add_visitor_session_id||sessionId);
    }else{
      const session=(await client.query(
        "SELECT id FROM sessions WHERE id=$1 AND organization_id=$2 AND status='active' LIMIT 1 FOR UPDATE",
        [sessionId,orgId]
      )).rows[0];
      if(!session){
        await client.query('ROLLBACK');
        return res.status(409).json({error:'This attendance session is no longer active. Refresh attendance before adding a visitor.'});
      }

      const joined=await ensureActiveAttendanceSessionMember(client,{
        organizationId:orgId,sessionId,userId
      });
      if(!joined){
        await client.query('ROLLBACK');
        return res.status(403).json({
          error:'You cannot join this attendance session with the current organization account.',
          code:'ATTENDANCE_SESSION_MEMBERSHIP_REQUIRED',
          request_id:req.nyeoRequestId||null
        });
      }

      const incomingNameKey=identityNameKey(normalizedName.display||rawName);
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['nyeocare:person-name:'+orgId+':'+incomingNameKey]);
      if(phone)await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['nyeocare:person-phone:'+orgId+':'+phone]);
      const candidates=await findIdentityCandidates(orgId,incomingNameKey,phone,client);
      const exactIdentity=candidates.find(candidate=>candidate.name_match&&candidate.phone_match);
      const candidatePayload=candidates.map(candidate=>({
        id:String(candidate.id),organization_id:String(candidate.organization_id),organization_name:req.org.name||null,display_name:candidate.display_name||[candidate.first_name,candidate.last_name].filter(Boolean).join(' ')||'Unnamed person',
        first_name:candidate.first_name||'',last_name:candidate.last_name||'',phone:candidate.phone||null,
        type:candidate.type||null,status:candidate.status||null,
        name_match:candidate.name_match===true,phone_match:candidate.phone_match===true,similar_name:candidate.similar_name===true
      }));
      if(pendingReview&&pendingReview.payload_hash!==proposalHash&&candidates.length){
        await client.query('ROLLBACK');
        return res.status(409).json({
          error:'This visitor proposal was edited in Review Center. Open the pending review so the latest proposed details are not overwritten.',
          code:'PERSON_IDENTITY_REVIEW_IN_PROGRESS',review_id:pendingReview.id,request_id:req.nyeoRequestId||null
        });
      }
      const reviewedIds=Array.isArray(identityReview?.candidate_ids)?[...new Set(identityReview.candidate_ids.map(value=>String(value)))].sort():[];
      const currentIds=candidatePayload.map(candidate=>candidate.id).sort();
      const changed=reviewedIds.length!==currentIds.length||reviewedIds.some((value,index)=>value!==currentIds[index]);
      if(candidates.length&&(identityReview?.confirmed!==true||changed)){
        const code=identityReview?.confirmed===true?'PERSON_IDENTITY_REVIEW_STALE':exactIdentity?'DUPLICATE_IDENTITY_NOT_DISTINCT':'PERSON_IDENTITY_REVIEW_REQUIRED';
        const review=await persistPersonIdentityReview(client,{
          organizationId:orgId,actorId:userId,clientRequestId:durableRequestKey,payloadHash:proposalHash,
          proposedPayload:proposal,candidates:candidatePayload,
          evidence:{code,request_id:req.nyeoRequestId||null,review_reasons:candidatePayload.map(candidate=>candidate.phone_match?'phone_already_used':candidate.name_match?'same_normalized_name':'similar_name'),session_id:sessionId},
          source:'manual_create'
        });
        await client.query('COMMIT');
        return res.status(409).json({
          error:exactIdentity?'A person with this same name and phone number already exists. Review the records and explicitly merge or keep the visitor separate.':'ARIA found possible matches. Review the existing records before saving this visitor.',
          code,review_id:review.id,review_status:review.status,request_id:req.nyeoRequestId||null,candidates:candidatePayload
        });
      }
      const now=new Date().toISOString();
      const metadata={
        attendance_add_visitor_request_id:requestId,
        attendance_add_visitor_session_id:sessionId,
        ...(phone?{
          contact_consent:{
            phone:true,
            status:'granted',
            source:'attendance_add_visitor',
            recorded_by:userId,
            recorded_at:now
          }
        }:{})
      };
      const phoneNumbers=phone?[{raw:rawPhone,normalized:phone,source:'attendance_add_visitor',verified:false}]:[];
      person=(await client.query(
        `INSERT INTO people(
           organization_id,first_name,last_name,display_name,phone,phone_numbers,
           type,status,source,created_by,metadata,living_truth
         )
         VALUES($1,$2,$3,$4,$5,$6::jsonb,'visitor','active','manual',$7,$8::jsonb,$9::jsonb)
         RETURNING id,first_name,last_name,display_name,phone,phone_numbers,type,status,created_at`,
        [
          orgId,firstName,lastName,normalizedName.display||null,phone,JSON.stringify(phoneNumbers),
          userId,JSON.stringify(metadata),
          JSON.stringify({status:'alive',confidence:90,source:'canonical_record',updated_at:now})
        ]
      )).rows[0];
      if(candidates.length)await recordIdentityReview(client,{organizationId:orgId,actorId:userId,actorRole:req.user.role,person,candidates,phone,source:'attendance_add_visitor_identity_review'});
      await client.query(
        `INSERT INTO public.person_create_requests(organization_id,client_request_id,payload_hash,person_id,created_by)
         VALUES($1,$2,$3,$4,$5)`,
        [orgId,durableRequestId,proposalHash,person.id,userId]
      );
      if(identityReview?.confirmed===true||candidates.length===0)await resolvePersonIdentityReviewByRequest(client,{
        organizationId:orgId,clientRequestId:durableRequestKey,payloadHash:proposalHash,actorId:userId,personId:person.id,
        action:identityReview?.confirmed===true&&candidates.length?'keep_separate':'no_current_identity_conflict',
        metadata:{
          source:identityReview?.confirmed===true&&candidates.length?'attendance_add_visitor_confirmation':'attendance_add_visitor_no_current_identity_conflict',
          session_id:sessionId,candidate_ids:currentIds,previous_candidate_ids:reviewedIds
        }
      });
    }

    await client.query(
      `INSERT INTO attendance_session_roster(organization_id,session_id,person_id,source)
       SELECT $1,$2,$3,'attendance_visitor'
       WHERE EXISTS(
         SELECT 1 FROM sessions
         WHERE id=$2 AND organization_id=$1 AND status='active'
       )
       ON CONFLICT DO NOTHING`,
      [orgId,effectiveSessionId,person.id]
    );

    await client.query('COMMIT');
  }catch(err){
    try{await client.query('ROLLBACK')}catch{}
    console.error('[ATTENDANCE] Add visitor error:',err);
    return res.status(500).json({error:'Could not add this visitor yet. Attendance has not been changed.'});
  }finally{
    client.release();
  }

  try{
    const publicPerson={...person};
    delete publicPerson.metadata;
    person=publicPerson;
    const event=await emitAriaEvent({
      organizationId:orgId,personId:person.id,type:'PERSON_CREATED',source:'manual',
      actorId:userId,actorRole:req.user.role,evidenceKind:'human_report',verificationStatus:'reported',confidence:1,
      metadata:{source:'attendance_add_visitor',session_id:effectiveSessionId,type:'visitor',contact_consent:Boolean(phone),request_id:requestId},
      eventKey:'attendance-add-visitor:'+orgId+':'+userId+':'+requestId
    });
    if(event)await directAriaEvent(event);
  }catch(err){console.error('[ATTENDANCE] Visitor created but ARIA event processing was deferred:',err)}

  return res.status(alreadyCreated?200:201).json({success:true,person,already_exists:alreadyCreated,identity_review_confirmed:Boolean(identityReview?.confirmed)});
});
