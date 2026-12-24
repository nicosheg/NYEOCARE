// scripts/operator-adoption-regression.js
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=path=>readFileSync(path,'utf8');
const home=read('pages/index.js');
const homeApi=read('pages/api/home/bootstrap.js');
const work=read('components/WorkToday.js');
const supportUi=read('components/OperatorSupportRequest.js');
const supportApi=read('pages/api/operator-support.js');
const pulseUi=read('components/OperatorExperiencePulse.js');
const pulseApi=read('pages/api/operator-pulse.js');
const pulseMigration=read('supabase/migrations/20261111160924_operator_experience_pulses.sql');
const oversight=read('pages/api/care-oversight/index.js');
const acknowledge=read('pages/api/care-oversight/acknowledge.js');
const reassignApi=read('pages/api/care-oversight/reassign.js');
const queue=read('lib/dailyQueue.js');
const priorityQueue=read('lib/aria/priorityQueue.js');
const directorEngine=read('lib/aria/directorEngine.js');
const actionableObservationTypes=read('lib/aria/actionableObservationTypes.js');
const actionabilityMigration=read('supabase/migrations/20261112113348_daily_queue_actionable_observations_only.sql');
const messaging=read('lib/aria/internalMessaging.js');
const oversightPage=read('pages/care-oversight.js');
const leadershipPanel=read('components/CareLeadershipPanel.js');
const onboarding=read('components/FirstExperience.js');
const attendance=read('components/AttendanceModal.js');
const fieldRuntime=read('components/FieldModeRuntime.js');

const checks=[
 ['Daily work, ARIA attention and director intelligence share one explicit allowlist of decision-relevant observations',!actionableObservationTypes.includes("'UNUSUAL_ABSENCE'")&&!actionableObservationTypes.includes("'ATTENDANCE_NOT_OBSERVED'")&&actionableObservationTypes.includes("'ARIA_PROCESSING_FAILURE'")&&priorityQueue.includes('ACTIONABLE_OBSERVATION_TYPES')&&directorEngine.includes('ACTIONABLE_OBSERVATION_TYPES')&&queue.includes('ACTIONABLE_OBSERVATION_TYPES')],
 ['Participation, profile edits and event context remain intelligence evidence, never automatic operator care tasks',!actionableObservationTypes.includes('PARTICIPATION_CONFIRMED')&&!actionableObservationTypes.includes('PERSON_UPDATE')&&!actionableObservationTypes.includes('EVENT_CONTEXT_CREATED')&&queue.includes('o.type=ANY($2::text[])')&&queue.includes('[orgId,ACTIONABLE_OBSERVATION_TYPES]')&&actionabilityMigration.includes('non_actionable_sources')&&actionabilityMigration.includes("status='dismissed'")],
 ['Home uses clear singular/plural copy that also covers messages, not just responsibilities',work.includes("(count===1?'thing':'things')")&&!work.includes("responsibility'+(count===1?'':'ies')")],
 ['Home makes the existing personal daily queue the first actionable surface while preserving ARIA Today',home.includes('import WorkToday')&&home.includes('<WorkToday data={data}')&&home.includes('onOpenAll={openBriefing}')&&!home.includes('nyHomeBrief')&&home.includes("const AttendanceModal=dynamic(()=>import('../components/AttendanceModal'),{ssr:false})")],
 ['Home passes the authenticated operator role and champion context instead of trusting client-selected role data',(home.includes("operatorRole=String(data.operator?.role||'')")||home.includes("operatorRole=String(data?.operator?.role||'')"))&&homeApi.includes('operator:{id:String(req.user.id),name:req.user.name||\'Operator\',role:req.user.role}')&&homeApi.includes('operator_champion:operatorChampion')],
 ['The work surface displays existing queue items, limits the preview and keeps the canonical ARIA Today entry point',work.includes('data?.queue')&&work.includes('items.slice(0,3)')&&work.includes('queue.laterCount')&&work.includes('onOpenAll')&&work.includes('Open ARIA Today →')],
 ['Help requests are attached to a currently assigned responsibility and use the existing internal message system',supportApi.includes('assigned_user_id=$3')&&supportApi.includes("task_kind<>'internal_message'")&&supportApi.includes('sendInternalMessage')&&supportApi.includes("kind:'operator_support_request'")],
 ['Help request delivery is transparent, idempotent, routed to the persisted recipient and its state survives a page reload',supportApi.includes('idempotencyKey')&&supportApi.includes('metadata->>\'queue_item_id\'=$3')&&supportApi.includes('sent.message?.recipient_name')&&supportApi.includes("active=true AND role='user'")&&supportUi.includes('This goes to')&&supportUi.includes('existing request check failed')&&supportUi.includes('sensitive personal details')],
 ['Only the authenticated operator can submit their weekly pulse, with a bounded 1–5 scale and one record per week',pulseApi.includes("req.user.role!=='user'")&&pulseApi.includes('validScore')&&pulseApi.includes('week_start')&&pulseApi.includes('submitted_at')],
 ['Weekly pulse storage is tenant-scoped, unique per operator/week and denied to direct browser roles',pulseMigration.includes('UNIQUE (organization_id,operator_user_id,week_start)')&&pulseMigration.includes('ENABLE ROW LEVEL SECURITY')&&pulseMigration.includes('FORCE ROW LEVEL SECURITY')&&pulseMigration.includes('operator_experience_pulses_server_only_deny')],
 ['The pulse asks the three intended questions, discloses account linkage and suppresses averages until at least three responses',pulseUi.includes('responsibilities easier to manage')&&pulseUi.includes('expected to do')&&pulseUi.includes('feel confident')&&pulseUi.includes('linked to your account')&&pulseUi.includes('combined averages only')&&oversight.includes('sufficient_sample')&&oversight.includes('>=3')&&pulseMigration.includes('UNIQUE (organization_id,operator_user_id,week_start)')],
 ['Care Oversight is owner/admin-only and reuses the canonical ARIA director plus existing daily queue, care feedback and review records',oversight.includes('withAdmin')&&oversight.includes('getDirectorBriefing')&&oversight.includes('getDailyQueue')&&oversight.includes('FROM care_feedback')&&oversight.includes('FROM scan_review_items')],
 ['Care Oversight does not use raw login, route or screen activity as an adoption measure',!oversight.includes('FROM aria_activity_log')&&!oversight.includes('JOIN aria_activity_log')&&oversight.includes('completed_count')&&oversight.includes('repeat_days')],
 ['Leadership detail is role-scoped; owner/admin differences are enforced in the server query',oversight.includes("req.user.role==='owner'")&&oversight.includes("u.role='user' OR u.id=$3")&&oversight.includes("s.role='user' OR s.id=$2")],
 ['Leadership sees only aggregate pulse responses, not individual answer rows',oversight.includes('AVG(ease_score)')&&oversight.includes('AVG(clarity_score)')&&oversight.includes('AVG(confidence_score)')&&!oversight.includes('operator_user_id::text')],
 ['Champion selection is a designation, not a new permission role, and only active user-role operators are eligible',oversight.includes("role='user'")&&oversight.includes('operator_champion_user_id')],
 ['Only owner/admin can acknowledge support requests, and a different leader cannot mark the recipient inbox as read',acknowledge.includes('withAdmin')&&acknowledge.includes("metadata->>'kind'='operator_support_request'")&&acknowledge.includes('support_acknowledged_at')&&acknowledge.includes('support_acknowledged_by')&&acknowledge.includes('String(message.recipient_user_id)===String(req.user.id)')&&acknowledge.includes('support_request_acknowledged')],
 ['Only owner/admin can reassign real queue responsibilities, admins cannot reassign other leaders work, and internal messages are not reassigned',reassignApi.includes('withAdmin')&&reassignApi.includes('actorRole:req.user.role')&&reassignApi.includes('reassignDailyQueueItem')&&queue.includes("item.task_kind==='internal_message'")&&queue.includes("assignee.role='user'")&&queue.includes("$4='owner'")&&queue.includes("AND role='user'")&&queue.includes('queue_reassigned')],
 ['Reassignment preserves an audit event and does not rewrite canonical care or person records',queue.includes('assigned_user_id=$1,status=\'pending\'')&&queue.includes('aria_activity_log')&&queue.includes('aria_daily_queue_item')],
 ['First-time Home copy explains the purpose and visibility differently for operators and leaders',onboarding.includes("experience==='home'&&role==='user'")&&onboarding.includes("experience==='home'&&['owner','admin'].includes(role)")&&onboarding.includes('not rank your logins')],
 ['Acknowledgement remains available until explicit leadership acknowledgement, independent of message-read state',leadershipPanel.includes("filter(x=>!x.support_acknowledged_at)")&&!leadershipPanel.includes('seen_at')],
 ['Leadership responsibility totals and workload exclude private internal-message inbox items',oversight.includes("WHERE organization_id=$1 AND task_kind<>'internal_message'")&&oversight.includes("AND q.task_kind<>'internal_message'")],
 ['Due-today counts use the organization-local current date and keep overdue responsibilities separate',oversight.includes("queue_date=$2::date")&&oversight.includes("queue_date<$2::date")&&leadershipPanel.includes('Due today')],
 ['Waiting support-request total is computed before the twenty-item display limit',oversight.includes("COUNT(*) FILTER (WHERE m.support_acknowledged_at IS NULL) OVER()")&&oversight.includes('supportRequests.rows[0]?.unacknowledged_total')],
 ['Operator support privacy guidance is displayed once without duplicated copy',supportUi.split('Please do not include sensitive personal details').length===2],
 ['Unacknowledged support requests do not disappear after 30 days',oversight.includes("(m.support_acknowledged_at IS NULL OR m.sent_at>=NOW()-INTERVAL '30 days')")],
 ['Support waiting counts match the complete server total, with the twenty-card preview disclosed',leadershipPanel.includes('summary.support_requests')&&leadershipPanel.includes('No requests waiting')&&oversight.includes('supportRequests.rows[0]?.unacknowledged_total')],
 ['Home work cards use a compact label/name hierarchy and a 44px touch target',work.includes('workItemHead')&&work.includes('workItemArrow')&&work.includes('min-height:44px')&&work.includes('white-space:nowrap')&&!work.includes('Open responsibility')&&!work.includes("return'RESPONSIBILITY'")],
 ['Home cards stay bounded and avoid horizontal overflow at legacy phone widths',work.includes('items.slice(0,3)')&&work.includes('min-width:0')&&work.includes('@media(max-width:340px)')&&work.includes('text-overflow:ellipsis')],
 ['ARIA briefing avoids a duplicate task count and uses a compact mobile surface',!home.includes('nyHomeBrief')&&work.includes('.workAll{min-height:44px')&&work.includes('workFooter')],
 ['Attendance save forces a Home read only after the server confirms the session is saved',attendance.includes("publishDataChange('attendance',{saved:true,session_id:session.session_id})")&&home.includes('forceRefreshRef.current=true')&&home.includes('onData=()=>load({background:true,force:true})')],
 ['Forced Home reads bypass the ten-second throttle and coalesce behind an in-flight request',home.includes('background=false,force=false')&&home.includes('if(!force&&Date.now()-lastLoadAt.current<10000)return')&&home.includes('forceRefreshRef.current=false;void load({background:true,force:true})')],
 ['Reconnect sync completes before Home refresh so offline marks cannot race the updated screen',fieldRuntime.indexOf('await syncFieldMode()')>=0&&fieldRuntime.indexOf('await syncFieldMode()')<fieldRuntime.indexOf('await refreshApp(reason)')&&fieldRuntime.includes('if(runPromise)return runPromise')],
 ['Home reloads the work queue when confirmed ARIA processing completes',home.includes('ariaProcessingSeenRef.current=true')&&home.includes('ariaProcessingSeenRef.current=false;void load({background:true,force:true})')&&home.includes('setInterval(refreshAttendance,5000)')]
];

if(checks.some(check=>!Array.isArray(check)||check.length!==2)){
 console.error('[OPERATOR ADOPTION] Invalid regression check declaration.');
 process.exit(1);
}
const failures=checks.filter(([,ok])=>!ok).map(([name])=>name);
for(const[name,ok]of checks)console.log((ok?'PASS: ':'FAIL: ')+name);
if(failures.length){
 console.error('[OPERATOR ADOPTION] FAILED:',failures.join(' | '));
 process.exit(1);
}
console.log('[OPERATOR ADOPTION] User-first Home, leadership boundaries, support, reassignment and weekly pulse contracts passed.');
