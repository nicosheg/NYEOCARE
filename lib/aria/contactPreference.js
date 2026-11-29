// lib/aria/contactPreference.js
import { emitAriaEvent } from './eventEmitter';

const CONTACT_ACTION_TYPES = ['SEND_MESSAGE', 'CARE_FOLLOW_UP', 'FOLLOW_UP', 'CHECK_IN', 'CALL', 'VISIT', 'CARE_CONTACT'];

export async function getRecordedContactPermission(db,organizationId,personId,actionMetadata={}) {
  if(!organizationId||!personId)throw new Error('organizationId and personId are required');

  const [restriction,latest]=await Promise.all([
    db.query(
      `SELECT created_at FROM aria_care_contexts
       WHERE organization_id=$1 AND person_id=$2 AND kind='other'
         AND metadata->>'do_not_contact'='true'
         AND metadata->>'superseded_at' IS NULL
         AND(ends_on IS NULL OR ends_on>=CURRENT_DATE)
       ORDER BY created_at DESC LIMIT 1`,
      [organizationId,personId]
    ),
    db.query(
      `SELECT COALESCE(metadata->>'contact_permission',metadata->>'contact_preference') permission,created_at,source,evidence_kind,verification_status,metadata
       FROM aria_events
       WHERE organization_id=$1 AND person_id=$2
         AND type='COMMUNICATION_PREFERENCE_CHANGED'
         AND (metadata ? 'contact_permission' OR metadata ? 'contact_preference')
       ORDER BY occurred_at DESC,created_at DESC LIMIT 1`,
      [organizationId,personId]
    )
  ]);

  const row=latest.rows[0]||null;
  const permission=String(row?.permission||'unknown').toLowerCase();
  const restrictionAt=restriction.rows[0]?.created_at?new Date(restriction.rows[0].created_at).getTime():0;
  const preferenceAt=row?.created_at?new Date(row.created_at).getTime():0;
  const explicitLaterAllow=permission==='allowed'&&preferenceAt>restrictionAt&&
    row?.source==='first_timer_welcome'&&
    row?.evidence_kind==='human_report'&&
    row?.verification_status==='reported'&&
    row?.metadata?.permission_source==='explicit_visitor_response_recorded_by_operator'&&
    Boolean(row?.metadata?.source_first_timer_step_event_id);
  if(restriction.rows.length&&!explicitLaterAllow)return 'do_not_contact';
  if(permission==='do_not_contact'||(actionMetadata?.contact_permission==='do_not_contact'&&!explicitLaterAllow))return 'do_not_contact';
  if(explicitLaterAllow||permission==='allowed'||actionMetadata?.contact_permission==='allowed')return 'allowed';
  return 'unknown';
}

export async function persistDoNotContact(db,{
  organizationId,personId,actorId,actorRole,
  source='care_intake',sourceType='intake',sourceId,
  privacyClass='sensitive',consentStatus='unknown'
}={}) {
  if(!db||!organizationId||!personId||!actorId||!sourceId) {
    throw Object.assign(new Error('A transaction, person, actor and source are required to record a no-contact restriction.'),{status:400});
  }
  const sourceMetadata=sourceType==='action'
    ? {source_action_id:sourceId}
    : sourceType==='first_timer'
      ? {source_first_timer_step_event_id:sourceId}
      : {source_intake_event_id:sourceId};

  await db.query(
    "SELECT pg_advisory_xact_lock(hashtextextended('nyeocare:daily-queue:'||$1,0))",
    [organizationId]
  );
  await db.query(
    'SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
    ['nyeocare:do-not-contact:'+organizationId+':'+personId]
  );

  const existing=await db.query(
    `SELECT id FROM aria_care_contexts
     WHERE organization_id=$1 AND person_id=$2 AND kind='other'
       AND metadata->>'do_not_contact'='true'
       AND metadata->>'superseded_at' IS NULL
       AND(ends_on IS NULL OR ends_on>=CURRENT_DATE)
     ORDER BY created_at DESC LIMIT 1`,
    [organizationId,personId]
  );
  if(!existing.rows.length) {
    await db.query(
      `INSERT INTO aria_care_contexts(
        organization_id,person_id,kind,starts_on,ends_on,service_type,note,metadata,created_by
      ) VALUES($1,$2,'other',CURRENT_DATE,NULL,NULL,$3,$4::jsonb,$5)`,
      [
        organizationId,
        personId,
        'Person asked the organization not to initiate further contact.',
        JSON.stringify({do_not_contact:true,source,...sourceMetadata,human_reported:true}),
        actorId
      ]
    );
  }

  await emitAriaEvent({
    organizationId,personId,type:'COMMUNICATION_PREFERENCE_CHANGED',
    source,actorId,actorRole,evidenceKind:'human_report',verificationStatus:'reported',
    confidence:1,
    privacyClass:privacyClass==='restricted'?'restricted':'sensitive',
    consentStatus,
    eventKey:'care-contact-preference:'+sourceId,
    metadata:{
      contact_permission:'do_not_contact',
      contact_preference:'do_not_contact',
      ...sourceMetadata,
      summary:'Person asked the organization not to initiate further contact.'
    }
  },db);

  await db.query(
    `UPDATE person_communications
     SET status='cancelled',
         metadata=COALESCE(metadata,'{}'::jsonb)||jsonb_build_object('cancelled_by_do_not_contact',true),
         updated_at=NOW()
     WHERE organization_id=$1 AND person_id=$2 AND direction='outbound' AND status='draft'`,
    [organizationId,personId]
  );
  await db.query(
    `UPDATE aria_actions
     SET status='cancelled',
         failure_reason='Person requested no further organization-initiated contact.',
         updated_at=NOW()
     WHERE organization_id=$1 AND person_id=$2
       AND status IN('proposed','approved','executing')
       AND upper(type)=ANY($3::text[])`,
    [organizationId,personId,CONTACT_ACTION_TYPES]
  );
  await db.query(
    `UPDATE aria_daily_queue_items q
     SET status='dismissed',
         completed_at=COALESCE(q.completed_at,NOW()),
         updated_at=NOW()
     FROM aria_actions a
     WHERE q.organization_id=a.organization_id
       AND q.source_id=a.id::text
       AND q.task_kind IN('follow_up','action')
       AND q.status IN('pending','deferred')
       AND a.organization_id=$1 AND a.person_id=$2
       AND a.status='cancelled'
       AND upper(a.type)=ANY($3::text[])`,
    [organizationId,personId,CONTACT_ACTION_TYPES]
  );
}
