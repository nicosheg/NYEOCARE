// lib/aria/firstTimerService.js
import crypto from 'node:crypto';
import pool from '../db';
import { emitAriaEvent } from './eventEmitter';
import { persistDoNotContact } from './contactPreference';
import { isContactPreferenceConflict } from './contactEvidence';
import { interpretFirstTimerNote } from './firstTimerInterpreter';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const STEPS = new Set(['understand', 'contact']);
const INTENTIONS = new Set(['just_visiting', 'exploring_church', 'looking_for_church', 'invited_by_someone', 'other_or_unsure', 'prefer_not_to_say']);
const PREFERENCES = new Set(['yes', 'no', 'not_asked']);
const clean = (value, max = 1200) => String(value ?? '').replace(/\u0000/g, '').trim().slice(0, max);
const keyForClaim = (journeyId, step) => 'first-timer-claim:' + journeyId + ':' + step;
const lockKey = (orgId, journeyId, step) => 'nyeocare:first-timer:' + orgId + ':' + journeyId + ':' + step;

function journeyStatus(step1, step2) {
  const a = step1?.status || 'unanswered';
  const b = step2?.status || 'unanswered';
  const resolved = value => value === 'completed' || value === 'dismissed';
  if (resolved(a) && resolved(b)) return a === 'dismissed' || b === 'dismissed' ? 'dismissed' : 'completed';
  if (resolved(a) || resolved(b)) return 'in_progress';
  return 'waiting';
}

function parseEvent(row) {
  if (!row) return null;
  return {
    event_id: row.id,
    status: row.metadata?.status || 'unanswered',
    ...(row.metadata?.step === 'understand' ? {
      visit_intention: row.metadata?.visit_intention || null,
      already_known: row.metadata?.already_known === true
    } : {}),
    ...(row.metadata?.step === 'contact' ? {
      contact_preference: row.metadata?.contact_preference || 'not_asked',
      contact_permission: row.metadata?.contact_permission || 'unknown'
    } : {}),
    actor_id: row.actor_id || null,
    actor_name: row.actor_name || null,
    recorded_at: row.occurred_at || row.created_at || null
  };
}

async function activeOperatorSuggestions(organizationId) {
  const result = await pool.query(
    `SELECT u.id::text id,u.name,u.role,
       MAX(l.occurred_at) AS last_active_at,
       COUNT(DISTINCT recent_suggestion.id)::int AS suggestions_today,
       MAX(recent_suggestion.occurred_at) AS last_suggested_at
     FROM users u
     JOIN aria_activity_log l
       ON l.organization_id=u.organization_id AND l.actor_id=u.id
      AND l.occurred_at>NOW()-INTERVAL '15 minutes'
      AND l.route NOT IN(
        '/api/diagnostics/client-error','/api/telemetry/performance',
        '/api/operator-pulse','/api/sms/webhook','/api/attendance/active-session'
      )
      AND (
        l.method='POST'
        OR l.route IN('/api/home/bootstrap','/api/people','/api/attendance/people')
      )
     LEFT JOIN LATERAL (
       SELECT suggested.id,suggested.occurred_at
       FROM aria_events suggested
       WHERE suggested.organization_id=u.organization_id
         AND suggested.type='FIRST_TIMER_WELCOME_CREATED'
         AND suggested.occurred_at>=date_trunc('day',NOW())
         AND suggested.metadata #>> '{journey,suggested_operator_id}'=u.id::text
     ) recent_suggestion ON true
     WHERE u.organization_id=$1 AND u.active=true
       AND u.role IN('owner','admin','leader','worker','user')
     GROUP BY u.id,u.name,u.role
     ORDER BY suggestions_today ASC,last_suggested_at ASC NULLS FIRST,last_active_at DESC,u.id ASC
     LIMIT 20`,
    [organizationId]
  );
  return result.rows;
}

export async function createFirstTimerJourneys(sessionId, organizationId) {
  if (!UUID.test(String(sessionId || '')) || !organizationId) {
    throw new Error('A valid saved attendance session and organization are required.');
  }
  const session = (await pool.query(
    `SELECT id,name,started_at,status
     FROM sessions WHERE id=$1 AND organization_id=$2 AND status='closed' LIMIT 1`,
    [sessionId, organizationId]
  )).rows[0];
  if (!session) return { created: 0, existing: 0 };

  const candidates = (await pool.query(
    `SELECT DISTINCT p.id person_id,
       COALESCE(NULLIF(p.display_name,''),NULLIF(BTRIM(CONCAT_WS(' ',p.first_name,p.last_name)),''),'This visitor') person_name
     FROM participation_records pr
     JOIN sessions s ON s.id=pr.session_id AND s.organization_id=pr.organization_id
     JOIN people p ON p.id=pr.person_id AND p.organization_id=pr.organization_id
     WHERE pr.organization_id=$1 AND pr.session_id=$2
       AND pr.participation_type='attendance'
       AND lower(BTRIM(COALESCE(p.type,'')))='visitor'
       AND COALESCE(p.status,'active')='active'
       AND EXISTS (
         SELECT 1 FROM attendance_records ar
         WHERE ar.organization_id=$1 AND ar.session_id=$2
           AND ar.people_id=p.id AND ar.present=true AND ar.confirmed=true
       )
       AND NOT EXISTS (
         SELECT 1 FROM participation_records previous
         WHERE previous.organization_id=pr.organization_id
           AND previous.person_id=pr.person_id
           AND previous.participation_type='attendance'
           AND previous.session_id IS DISTINCT FROM pr.session_id
           AND previous.occurred_at<s.started_at
       )
       AND NOT EXISTS (
         SELECT 1 FROM attendance_records previous
         LEFT JOIN sessions previous_session
           ON previous_session.id=previous.session_id
          AND previous_session.organization_id=previous.organization_id
         WHERE previous.organization_id=$1 AND previous.people_id=p.id
           AND previous.present=true AND previous.confirmed=true
           AND previous.session_id IS DISTINCT FROM $2::uuid
           AND COALESCE(previous_session.started_at,previous.attendance_date::timestamptz,previous.marked_at)<s.started_at
       )
     ORDER BY person_name,p.id`,
    [organizationId, sessionId]
  )).rows;

  if (!candidates.length) return { created: 0, existing: 0 };
  const operators = await activeOperatorSuggestions(organizationId);
  let created = 0, existing = 0;
  for (const person of candidates) {
    const suggestion = operators.length ? operators[created % operators.length] : null;
    const event = await emitAriaEvent({
      organizationId,
      personId: person.person_id,
      type: 'FIRST_TIMER_WELCOME_CREATED',
      source: 'confirmed_attendance',
      evidenceKind: 'fact',
      verificationStatus: 'verified',
      confidence: 1,
      scopeLevel: 'organization',
      privacyClass: 'standard',
      consentStatus: 'unknown',
      occurredAt: session.started_at,
      eventKey: 'first-timer-welcome:' + sessionId + ':' + person.person_id,
      metadata: {
        journey: {
          version: 1,
          status: 'waiting',
          session_id: sessionId,
          session_name: session.name,
          first_recorded_attendance: true,
          suggested_operator_id: suggestion?.id || null,
          suggested_operator_name: suggestion?.name || null,
          suggested_operator_role: suggestion?.role || null,
          suggested_at: suggestion ? new Date().toISOString() : null,
          distribution_window_minutes: 15
        },
        evidence: {
          source: 'confirmed_participation',
          session_id: sessionId,
          fact: 'This is the first confirmed attendance currently recorded for this visitor in NYEOCARE.',
          limitation: 'This does not prove the person has never visited before or that nobody has already welcomed them.'
        }
      }
    });
    if (event) created++;
    else existing++;
  }
  return { created, existing, suggested_operator_count: operators.length };
}

async function findJourney(client, organizationId, journeyId) {
  const result = await client.query(
    `SELECT e.id,e.person_id,e.occurred_at,e.metadata,
       p.display_name,p.first_name,p.last_name,p.type person_type,p.status person_status
     FROM aria_events e
     JOIN people p ON p.id=e.person_id AND p.organization_id=e.organization_id
     WHERE e.id=$1::uuid AND e.organization_id=$2
       AND e.type='FIRST_TIMER_WELCOME_CREATED'
     LIMIT 1 FOR SHARE OF e,p`,
    [journeyId, organizationId]
  );
  return result.rows[0] || null;
}

async function findClaim(client, organizationId, journeyId, step) {
  const result = await client.query(
    `SELECT c.id,c.actor_id,c.expires_at,u.name actor_name
     FROM aria_events c
     LEFT JOIN users u ON u.id=c.actor_id AND u.organization_id=c.organization_id
     WHERE c.organization_id=$1 AND c.event_key=$2
       AND c.type='FIRST_TIMER_STEP_CLAIMED'
     LIMIT 1 FOR UPDATE OF c`,
    [organizationId, keyForClaim(journeyId, step)]
  );
  return result.rows[0] || null;
}

async function acquireClaim(client, organizationId, journey, step, actorId, actorRole, takeOver = false) {
  const key = keyForClaim(journey.id, step);
  const existing = await findClaim(client, organizationId, journey.id, step);
  const active = existing && existing.expires_at && new Date(existing.expires_at).getTime() > Date.now();
  if (active && String(existing.actor_id) !== String(actorId) && !takeOver) {
    throw Object.assign(new Error((existing.actor_name || 'Another operator') + ' is currently handling this step.'), {
      status: 409, code: 'FIRST_TIMER_STEP_CLAIMED', claim_owner: existing.actor_name || 'Another operator'
    });
  }
  if (active && String(existing.actor_id) !== String(actorId) && takeOver) {
    await emitAriaEvent({
      organizationId,
      personId: journey.person_id,
      type: 'FIRST_TIMER_STEP_CLAIM_TAKEN_OVER',
      source: 'first_timer_operator',
      actorId,
      actorRole,
      evidenceKind: 'human_report',
      verificationStatus: 'reported',
      confidence: 1,
      privacyClass: 'standard',
      consentStatus: 'unknown',
      eventKey: 'first-timer-claim-takeover:' + journey.id + ':' + step + ':' + crypto.randomUUID(),
      metadata: {
        journey_event_id: journey.id,
        step,
        previous_operator_id: existing.actor_id,
        next_operator_id: actorId,
        previous_operator_name: existing.actor_name || null
      }
    }, client);
  }
  const claim = await client.query(
    `INSERT INTO aria_events(
       organization_id,person_id,type,actor_id,actor_role,source,event_key,metadata,
       occurred_at,evidence_kind,confidence,verification_status,scope_level,expires_at,
       privacy_class,consent_status,processing_status,processing_attempts
     )
     VALUES($1,$2,'FIRST_TIMER_STEP_CLAIMED',$3,$4,'first_timer_operator',$5,$6::jsonb,
       NOW(),'human_report',1,'reported','organization',NOW()+INTERVAL '3 minutes',
       'standard','unknown','completed',0)
     ON CONFLICT(organization_id,event_key) DO UPDATE
       SET actor_id=EXCLUDED.actor_id,actor_role=EXCLUDED.actor_role,
           metadata=EXCLUDED.metadata,occurred_at=NOW(),
           expires_at=NOW()+INTERVAL '3 minutes',processing_status='completed',
           processed_at=NOW()
       WHERE aria_events.expires_at IS NULL
          OR aria_events.expires_at<=NOW()
          OR aria_events.actor_id=EXCLUDED.actor_id
          OR $7::boolean=true
     RETURNING actor_id,expires_at`,
    [organizationId, journey.person_id, actorId, actorRole, key, JSON.stringify({ journey_event_id: journey.id, step, temporary: true }), takeOver]
  );
  if (!claim.rows.length) {
    throw Object.assign(new Error('Another operator has started this step. Refresh the card or take over the interaction.'), {
      status: 409, code: 'FIRST_TIMER_STEP_CLAIMED'
    });
  }
  return claim.rows[0];
}

export async function claimFirstTimerStep({ organizationId, journeyId, step, actorId, actorRole, takeOver = false }) {
  if (!UUID.test(String(journeyId || '')) || !STEPS.has(step)) {
    throw Object.assign(new Error('Choose a valid first-timer journey and step.'), { status: 400 });
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [lockKey(organizationId, journeyId, step)]);
    const journey = await findJourney(client, organizationId, journeyId);
    if (!journey) throw Object.assign(new Error('This first-timer journey is no longer available.'), { status: 404 });
    const claim = await acquireClaim(client, organizationId, journey, step, actorId, actorRole, takeOver);
    await client.query('COMMIT');
    return { success: true, claim };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function releaseFirstTimerStep({ organizationId, journeyId, step, actorId }) {
  if (!UUID.test(String(journeyId || '')) || !STEPS.has(step)) return { success: true };
  const result = await pool.query(
    `UPDATE aria_events SET expires_at=NOW(),
       metadata=COALESCE(metadata,'{}'::jsonb)||jsonb_build_object('released_at',NOW())
     WHERE organization_id=$1 AND event_key=$2
       AND type='FIRST_TIMER_STEP_CLAIMED' AND actor_id=$3
     RETURNING id`,
    [organizationId, keyForClaim(journeyId, step), actorId]
  );
  return { success: true, released: result.rowCount > 0 };
}

async function savePrivateNote(client, { organizationId, journey, actorId, actorRole, stepEventId, note, clearNote }) {
  if (note) {
    await emitAriaEvent({
      organizationId,
      personId: journey.person_id,
      type: 'FIRST_TIMER_PRIVATE_NOTE_RECORDED',
      source: 'first_timer_operator',
      actorId,
      actorRole,
      evidenceKind: 'human_report',
      verificationStatus: 'reported',
      confidence: 1,
      privacyClass: 'restricted',
      consentStatus: 'unknown',
      eventKey: 'first-timer-private-note:' + stepEventId,
      metadata: {
        journey_event_id: journey.id,
        step_event_id: stepEventId,
        step: 'understand',
        note,
        handling: 'restricted_to_author_and_owner_admin'
      }
    }, client);
  } else if (clearNote) {
    await emitAriaEvent({
      organizationId,
      personId: journey.person_id,
      type: 'FIRST_TIMER_PRIVATE_NOTE_CLEARED',
      source: 'first_timer_operator',
      actorId,
      actorRole,
      evidenceKind: 'human_report',
      verificationStatus: 'reported',
      confidence: 1,
      privacyClass: 'restricted',
      consentStatus: 'unknown',
      eventKey: 'first-timer-private-note-cleared:' + stepEventId,
      metadata: { journey_event_id: journey.id, step_event_id: stepEventId, step: 'understand' }
    }, client);
  }
}

async function recordInterpretation({ organizationId, journey, actorId, actorRole, stepEvent, note }) {
  const interpretationEventKey='first-timer-interpretation:'+stepEvent.id;
  const existing=await pool.query(
    "SELECT metadata FROM aria_events WHERE organization_id=$1 AND event_key=$2 AND type='FIRST_TIMER_INTERPRETATION_RECORDED' LIMIT 1",
    [organizationId,interpretationEventKey]
  );
  if(existing.rows.length) {
    const metadata=existing.rows[0].metadata||{};
    return {
      status:metadata.status||'needs_review',
      confidence:Number(metadata.confidence)||0,
      sensitive_note_held:metadata.sensitive_note_held===true
    };
  }

  if(!note) {
    const retainedNote=await latestFirstTimerNote(pool,organizationId,journey.id);
    if(retainedNote) {
      const prior=await pool.query(
        `SELECT metadata FROM aria_events
         WHERE organization_id=$1 AND type='FIRST_TIMER_INTERPRETATION_RECORDED'
           AND metadata->>'journey_event_id'=$2
         ORDER BY occurred_at DESC,created_at DESC LIMIT 1`,
        [organizationId,journey.id]
      );
      const priorMetadata=prior.rows[0]?.metadata||{};
      return {
        status:priorMetadata.status||'human_review_required',
        confidence:Number(priorMetadata.confidence)||0,
        sensitive_note_held:true
      };
    }
    const optionLabels={
      just_visiting:'Just visiting',
      exploring_church:'Exploring the church',
      looking_for_church:'Looking for a church to belong to',
      invited_by_someone:'Invited by someone',
      other_or_unsure:'Other or not sure',
      prefer_not_to_say:'Prefer not to say'
    };
    await emitAriaEvent({
      organizationId,
      personId:journey.person_id,
      type:'FIRST_TIMER_INTERPRETATION_RECORDED',
      source:'first_timer_structured_response',
      actorId,
      actorRole,
      evidenceKind:'human_report',
      verificationStatus:'reported',
      confidence:1,
      privacyClass:'standard',
      consentStatus:'unknown',
      eventKey:interpretationEventKey,
      metadata:{
        journey_event_id:journey.id,
        step_event_id:stepEvent.id,
        status:'understood',
        visit_intention:stepEvent.metadata.visit_intention,
        visit_intention_label:optionLabels[stepEvent.metadata.visit_intention]||'Not known',
        personal_context:null,
        interests:[],
        prayer_request:false,
        support_request:false,
        unanswered_questions:[],
        uncertainties:[],
        contradictions:[],
        evidence:[{field:'visit_intention',source:'operator_selection',value:stepEvent.metadata.visit_intention}],
        confidence:1,
        interpreter_version:'first-timer-v1',
        note_sent_to_model:false
      }
    });
    return {status:'understood',confidence:1,sensitive_note_held:false};
  }

  const interpretation=await interpretFirstTimerNote({
    organizationId,
    note,
    visitIntention:stepEvent.metadata.visit_intention,
    personName:journey.display_name||[journey.first_name,journey.last_name].filter(Boolean).join(' ')
  });
  await emitAriaEvent({
    organizationId,
    personId:journey.person_id,
    type:'FIRST_TIMER_INTERPRETATION_RECORDED',
    source:'first_timer_interpreter',
    actorId,
    actorRole,
    evidenceKind:'inference',
    verificationStatus:'inferred',
    confidence:interpretation.confidence,
    privacyClass:'restricted',
    consentStatus:'unknown',
    eventKey:interpretationEventKey,
    metadata:{
      journey_event_id:journey.id,
      step_event_id:stepEvent.id,
      ...interpretation,
      interpreter_version:'first-timer-v1',
      note_sent_to_model:interpretation.note_sent_to_model===true
    }
  });
  return {
    status:interpretation.status,
    confidence:interpretation.confidence,
    sensitive_note_held:interpretation.sensitive_note_held===true
  };
}

async function latestFirstTimerNote(client,organizationId,journeyId) {
  const result=await client.query(
    `SELECT type,metadata
     FROM aria_events
     WHERE organization_id=$1
       AND type IN('FIRST_TIMER_PRIVATE_NOTE_RECORDED','FIRST_TIMER_PRIVATE_NOTE_CLEARED')
       AND metadata->>'journey_event_id'=$2
     ORDER BY occurred_at DESC,created_at DESC LIMIT 1`,
    [organizationId,journeyId]
  );
  const row=result.rows[0];
  return row?.type==='FIRST_TIMER_PRIVATE_NOTE_RECORDED'?String(row.metadata?.note||''):'';
}

export async function saveFirstTimerStep({
  organizationId, journeyId, step, status='completed', actorId, actorRole,
  requestId, visitIntention=null, note='', clearNote=false, contactPreference=null, alreadyKnown=false
}) {
  if(!UUID.test(String(journeyId||''))||!STEPS.has(step)||!UUID.test(String(requestId||''))) {
    throw Object.assign(new Error('The journey, step and request identifier must be valid.'),{status:400});
  }
  if(!['completed','dismissed'].includes(status)) {
    throw Object.assign(new Error('A step must be completed or explicitly dismissed.'),{status:400});
  }
  if(step==='understand'&&status==='completed'&&!INTENTIONS.has(visitIntention)) {
    throw Object.assign(new Error('Select the response the visitor actually gave.'),{status:400});
  }
  if(step==='contact'&&status==='completed'&&!PREFERENCES.has(contactPreference)) {
    throw Object.assign(new Error('Record yes, no, or not asked. Do not guess.'),{status:400});
  }

  const safeNote=clean(note,1200);
  const fingerprint=crypto.createHash('sha256').update(JSON.stringify({
    step,status,
    visitIntention:status==='completed'&&step==='understand'?visitIntention:null,
    contactPreference:status==='completed'&&step==='contact'?contactPreference:null,
    note:safeNote,clearNote:clearNote===true,alreadyKnown:alreadyKnown===true
  })).digest('hex');
  const client=await pool.connect();
  let stepEvent=null;
  let journeyForInterpretation=null;
  let noteForInterpretation='';
  let shouldInterpret=false;
  let transactionOpen=false;

  try {
    await client.query('BEGIN');
    transactionOpen=true;
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[lockKey(organizationId,journeyId,'journey-write')]);
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[lockKey(organizationId,journeyId,step)]);
    const journey=await findJourney(client,organizationId,journeyId);
    if(!journey||String(journey.person_status||'active')!=='active') {
      throw Object.assign(new Error('This visitor or journey is no longer active.'),{status:404});
    }

    if(step==='understand'&&status==='completed') {
      const previousContact=await client.query(
        `SELECT metadata FROM aria_events
         WHERE organization_id=$1 AND type='FIRST_TIMER_STEP_RECORDED'
           AND metadata->>'journey_event_id'=$2
           AND metadata->>'step'='contact' AND metadata->>'status'='completed'
         ORDER BY occurred_at DESC,created_at DESC LIMIT 1`,
        [organizationId,journeyId]
      );
      const savedPreference=previousContact.rows[0]?.metadata?.contact_preference;
      if(['yes','no'].includes(String(savedPreference||''))&&isContactPreferenceConflict(safeNote,savedPreference)) {
        throw Object.assign(new Error('The updated note conflicts with the contact preference already recorded. Clarify directly with the visitor, then update the note or preference so both records agree.'),{
          status:409,code:'FIRST_TIMER_CONTACT_CONFLICT'
        });
      }
    }

    if(step==='contact'&&status==='completed'&&contactPreference==='not_asked') {
      const previousExplicit=await client.query(
        `SELECT metadata->>'contact_preference' AS contact_preference
         FROM aria_events
         WHERE organization_id=$1 AND type='FIRST_TIMER_STEP_RECORDED'
           AND metadata->>'journey_event_id'=$2
           AND metadata->>'step'='contact' AND metadata->>'status'='completed'
         ORDER BY occurred_at DESC,created_at DESC LIMIT 1`,
        [organizationId,journeyId]
      );
      if(['yes','no'].includes(String(previousExplicit.rows[0]?.contact_preference||''))) {
        throw Object.assign(new Error('A previously recorded explicit answer cannot be changed back to “not asked”. Confirm the visitor’s current preference with them and record yes or no.'),{
          status:409,code:'FIRST_TIMER_EXPLICIT_PERMISSION_CANNOT_BE_ERASED'
        });
      }
    }

    if(step==='contact'&&status==='completed') {
      const noteForConflict=await latestFirstTimerNote(client,organizationId,journeyId);
      if(isContactPreferenceConflict(noteForConflict,contactPreference)) {
        throw Object.assign(new Error('The note contains conflicting contact instructions or does not match the selected preference. Please clarify directly with the visitor before saving. No contact permission was changed.'),{
          status:409,code:'FIRST_TIMER_CONTACT_CONFLICT'
        });
      }
    }

    const claim=await findClaim(client,organizationId,journeyId,step);
    if(claim?.expires_at&&new Date(claim.expires_at).getTime()>Date.now()&&String(claim.actor_id)!==String(actorId)) {
      throw Object.assign(new Error((claim.actor_name||'Another operator')+' is currently handling this step.'),{
        status:409,code:'FIRST_TIMER_STEP_CLAIMED',claim_owner:claim.actor_name||'Another operator'
      });
    }
    await acquireClaim(client,organizationId,journey,step,actorId,actorRole,false);

    const eventKey='first-timer-step:'+journeyId+':'+step+':'+requestId;
    const existing=(await client.query(
      'SELECT id,metadata FROM aria_events WHERE organization_id=$1 AND event_key=$2 LIMIT 1 FOR UPDATE',
      [organizationId,eventKey]
    )).rows[0];

    if(existing) {
      if(existing.metadata?.request_fingerprint!==fingerprint) {
        throw Object.assign(new Error('This request identifier was already used for different step details.'),{status:409});
      }
      stepEvent=existing;
    } else {
      stepEvent=await emitAriaEvent({
        organizationId,
        personId:journey.person_id,
        type:'FIRST_TIMER_STEP_RECORDED',
        source:'first_timer_operator',
        actorId,
        actorRole,
        evidenceKind:'human_report',
        verificationStatus:'reported',
        confidence:1,
        privacyClass:'standard',
        consentStatus:'unknown',
        eventKey,
        metadata:{
          journey_event_id:journey.id,
          step,
          status,
          request_fingerprint:fingerprint,
          ...(status==='completed'&&step==='understand'?{visit_intention:visitIntention,already_known:alreadyKnown===true}:{}),
          ...(status==='completed'&&step==='contact'?{
            contact_preference:contactPreference,
            contact_permission:contactPreference==='yes'?'allowed':contactPreference==='no'?'do_not_contact':'unknown',
            permission_source:'explicit_visitor_response_recorded_by_operator'
          }:{})
        }
      },client);
      if(!stepEvent) {
        stepEvent=(await client.query(
          'SELECT id,metadata FROM aria_events WHERE organization_id=$1 AND event_key=$2 LIMIT 1',
          [organizationId,eventKey]
        )).rows[0];
      }
    }
    if(!stepEvent)throw new Error('The first-timer response could not be saved.');

    if(step==='contact'&&status==='completed'&&contactPreference==='yes') {
      await client.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
        ['nyeocare:do-not-contact:'+organizationId+':'+journey.person_id]
      );
      const previousOptOut=(await client.query(
        `SELECT id FROM aria_events
         WHERE organization_id=$1 AND person_id=$2
           AND type='COMMUNICATION_PREFERENCE_CHANGED'
           AND COALESCE(metadata->>'contact_permission',metadata->>'contact_preference')='do_not_contact'
         ORDER BY occurred_at DESC,created_at DESC LIMIT 1`,
        [organizationId,journey.person_id]
      )).rows[0]||null;
      const preferenceEventKey='first-timer-contact-preference:'+stepEvent.id;
      const preferenceEvent=await emitAriaEvent({
        organizationId,
        personId:journey.person_id,
        type:'COMMUNICATION_PREFERENCE_CHANGED',
        source:'first_timer_welcome',
        actorId,
        actorRole,
        evidenceKind:'human_report',
        verificationStatus:'reported',
        confidence:1,
        privacyClass:'sensitive',
        consentStatus:'granted',
        eventKey:preferenceEventKey,
        supersedesEventId:previousOptOut?.id||null,
        metadata:{
          contact_permission:'allowed',
          contact_preference:'allowed',
          source_first_timer_step_event_id:stepEvent.id,
          permission_source:'explicit_visitor_response_recorded_by_operator',
          summary:'Visitor explicitly agreed to a personal follow-up about their visit.'
        }
      },client);
      const preferenceEventId=preferenceEvent?.id||(await client.query(
        'SELECT id FROM aria_events WHERE organization_id=$1 AND event_key=$2 LIMIT 1',
        [organizationId,preferenceEventKey]
      )).rows[0]?.id||null;
      if(!preferenceEventId)throw new Error('The explicit permission event could not be verified; the existing no-contact restriction remains active.');
      await client.query(
        `UPDATE aria_care_contexts
         SET metadata=COALESCE(metadata,'{}'::jsonb)||jsonb_build_object(
           'superseded_at',NOW(),
           'superseded_by_explicit_permission_event_id',$3::text,
           'superseded_by_first_timer_step_event_id',$4::text,
           'supersession_reason','later_explicit_visitor_permission'
         ),
         updated_at=NOW()
         WHERE organization_id=$1 AND person_id=$2 AND kind='other'
           AND metadata->>'do_not_contact'='true'
           AND metadata->>'superseded_at' IS NULL
           AND(ends_on IS NULL OR ends_on>=CURRENT_DATE)
         RETURNING id`,
        [organizationId,journey.person_id,preferenceEventId,stepEvent.id]
      );
    } else if(step==='contact'&&status==='completed'&&contactPreference==='no') {
      await persistDoNotContact(client,{
        organizationId,
        personId:journey.person_id,
        actorId,
        actorRole,
        source:'first_timer_welcome',
        sourceType:'first_timer',
        sourceId:stepEvent.id,
        privacyClass:'sensitive',
        consentStatus:'declined'
      });
    }

    if(step==='understand'&&status==='completed') {
      await savePrivateNote(client,{
        organizationId,journey,actorId,actorRole,stepEventId:stepEvent.id,
        note:safeNote,clearNote:clearNote===true
      });
      shouldInterpret=true;
      journeyForInterpretation=journey;
      noteForInterpretation=safeNote;
    }

    await client.query(
      `UPDATE aria_events SET expires_at=NOW(),
         metadata=COALESCE(metadata,'{}'::jsonb)||jsonb_build_object('released_at',NOW())
       WHERE organization_id=$1 AND event_key=$2
         AND type='FIRST_TIMER_STEP_CLAIMED' AND actor_id=$3`,
      [organizationId,keyForClaim(journeyId,step),actorId]
    );
    await client.query('COMMIT');
    transactionOpen=false;
  } catch(error) {
    if(transactionOpen)await client.query('ROLLBACK').catch(()=>{});
    throw error;
  } finally {
    client.release();
  }

  let interpretation=null;
  if(shouldInterpret) {
    try {
      interpretation=await recordInterpretation({
        organizationId,
        journey:journeyForInterpretation,
        actorId,
        actorRole,
        stepEvent,
        note:noteForInterpretation
      });
    } catch(error) {
      console.error('[FIRST TIMER] note interpretation could not be recorded:',error?.message||error);
      interpretation={
        status:'interpretation_pending',
        confidence:0,
        sensitive_note_held:Boolean(noteForInterpretation),
        note_sent_to_model:false
      };
    }
  }
  return {success:true,step_event_id:stepEvent.id,interpretation};
}

export async function listFirstTimerJourneys({ organizationId, actorId, actorRole, status = 'open', limit = 100 }) {
  const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 200);
  const role = String(actorRole || '').toLowerCase();
  const result = await pool.query(
    `SELECT e.id,e.person_id,e.occurred_at,e.created_at,e.metadata,
       p.display_name,p.first_name,p.last_name,
       s1.id step1_id,s1.actor_id step1_actor_id,s1.actor_name step1_actor_name,s1.occurred_at step1_at,s1.metadata step1_metadata,
       s2.id step2_id,s2.actor_id step2_actor_id,s2.actor_name step2_actor_name,s2.occurred_at step2_at,s2.metadata step2_metadata,
       n.id note_id,n.actor_id note_actor_id,n.type note_type,n.metadata note_metadata,
       i.id interpretation_id,i.actor_id interpretation_actor_id,i.privacy_class interpretation_privacy_class,i.metadata interpretation_metadata,
       c1.actor_id claim1_actor_id,c1.actor_name claim1_actor_name,c1.expires_at claim1_expires_at,
       c2.actor_id claim2_actor_id,c2.actor_name claim2_actor_name,c2.expires_at claim2_expires_at
     FROM aria_events e
     JOIN people p ON p.id=e.person_id AND p.organization_id=e.organization_id AND COALESCE(p.status,'active')='active'
     LEFT JOIN LATERAL (
       SELECT x.id,x.actor_id,u.name actor_name,x.occurred_at,x.metadata
       FROM aria_events x LEFT JOIN users u ON u.id=x.actor_id AND u.organization_id=x.organization_id
       WHERE x.organization_id=e.organization_id AND x.type='FIRST_TIMER_STEP_RECORDED'
         AND x.metadata->>'journey_event_id'=e.id::text AND x.metadata->>'step'='understand'
       ORDER BY x.occurred_at DESC,x.created_at DESC LIMIT 1
     ) s1 ON true
     LEFT JOIN LATERAL (
       SELECT x.id,x.actor_id,u.name actor_name,x.occurred_at,x.metadata
       FROM aria_events x LEFT JOIN users u ON u.id=x.actor_id AND u.organization_id=x.organization_id
       WHERE x.organization_id=e.organization_id AND x.type='FIRST_TIMER_STEP_RECORDED'
         AND x.metadata->>'journey_event_id'=e.id::text AND x.metadata->>'step'='contact'
       ORDER BY x.occurred_at DESC,x.created_at DESC LIMIT 1
     ) s2 ON true
     LEFT JOIN LATERAL (
       SELECT x.id,x.actor_id,x.type,x.metadata
       FROM aria_events x
       WHERE x.organization_id=e.organization_id
         AND x.type IN('FIRST_TIMER_PRIVATE_NOTE_RECORDED','FIRST_TIMER_PRIVATE_NOTE_CLEARED')
         AND x.metadata->>'journey_event_id'=e.id::text
       ORDER BY x.occurred_at DESC,x.created_at DESC LIMIT 1
     ) n ON true
     LEFT JOIN LATERAL (
       SELECT x.id,x.actor_id,x.privacy_class,x.metadata
       FROM aria_events x
       WHERE x.organization_id=e.organization_id AND x.type='FIRST_TIMER_INTERPRETATION_RECORDED'
         AND x.metadata->>'journey_event_id'=e.id::text
       ORDER BY x.occurred_at DESC,x.created_at DESC LIMIT 1
     ) i ON true
     LEFT JOIN LATERAL (
       SELECT x.actor_id,u.name actor_name,x.expires_at
       FROM aria_events x LEFT JOIN users u ON u.id=x.actor_id AND u.organization_id=x.organization_id
       WHERE x.organization_id=e.organization_id AND x.event_key='first-timer-claim:'||e.id::text||':understand'
         AND x.type='FIRST_TIMER_STEP_CLAIMED' LIMIT 1
     ) c1 ON true
     LEFT JOIN LATERAL (
       SELECT x.actor_id,u.name actor_name,x.expires_at
       FROM aria_events x LEFT JOIN users u ON u.id=x.actor_id AND u.organization_id=x.organization_id
       WHERE x.organization_id=e.organization_id AND x.event_key='first-timer-claim:'||e.id::text||':contact'
         AND x.type='FIRST_TIMER_STEP_CLAIMED' LIMIT 1
     ) c2 ON true
     WHERE e.organization_id=$1 AND e.type='FIRST_TIMER_WELCOME_CREATED'
     ORDER BY e.occurred_at DESC,e.created_at DESC
     LIMIT $2`,
    [organizationId, safeLimit]
  );

  const items = result.rows.map(row => {
    const step1 = parseEvent(row.step1_id ? { id:row.step1_id,actor_id:row.step1_actor_id,actor_name:row.step1_actor_name,occurred_at:row.step1_at,metadata:row.step1_metadata } : null);
    const step2 = parseEvent(row.step2_id ? { id:row.step2_id,actor_id:row.step2_actor_id,actor_name:row.step2_actor_name,occurred_at:row.step2_at,metadata:row.step2_metadata } : null);
    const overall = journeyStatus(step1, step2);
    const noteAllowed = row.note_type === 'FIRST_TIMER_PRIVATE_NOTE_RECORDED' && row.note_metadata?.note &&
      (String(row.note_actor_id) === String(actorId) || ['owner','admin'].includes(role));
    const noteHidden = row.note_type === 'FIRST_TIMER_PRIVATE_NOTE_RECORDED' && !noteAllowed;
    const interpretationPrivacy=row.interpretation_privacy_class;
    const interpretationAllowed=row.interpretation_metadata&&(
      interpretationPrivacy==='standard'||String(row.interpretation_actor_id)===String(actorId)||
      (interpretationPrivacy==='sensitive'&&['owner','admin','leader'].includes(role))||
      (interpretationPrivacy==='restricted'&&['owner','admin'].includes(role))
    );
    const claims = {
      understand: row.claim1_expires_at && new Date(row.claim1_expires_at).getTime() > Date.now()
        ? { actor_id: row.claim1_actor_id, actor_name: row.claim1_actor_name } : null,
      contact: row.claim2_expires_at && new Date(row.claim2_expires_at).getTime() > Date.now()
        ? { actor_id: row.claim2_actor_id, actor_name: row.claim2_actor_name } : null
    };
    return {
      id: row.id,
      person_id: row.person_id,
      person_name: row.display_name || [row.first_name,row.last_name].filter(Boolean).join(' ').trim() || 'This visitor',
      session_id: row.metadata?.journey?.session_id || null,
      session_name: row.metadata?.journey?.session_name || 'Service',
      occurred_at: row.occurred_at,
      created_at: row.created_at,
      suggested_operator_id: row.metadata?.journey?.suggested_operator_id || null,
      suggested_operator_name: row.metadata?.journey?.suggested_operator_name || null,
      step1,
      step2,
      note: noteAllowed ? row.note_metadata.note : null,
      note_hidden: noteHidden,
      interpretation: interpretationAllowed ? row.interpretation_metadata : null,
      claims,
      status: overall
    };
  });
  const visible = status === 'all' ? items : items.filter(item => item.status === 'waiting' || item.status === 'in_progress');
  return { items: visible, total_open: visible.length };
}
