// scripts/attendance-register-truth-regression.js
const assert=require('node:assert/strict');
const fs=require('node:fs');
const read=path=>fs.readFileSync(path,'utf8');

const files={
 registerMigration:read('supabase/migrations/20261030144541_attendance_register_truth_and_provenance.sql'),
 autoCloseMigration:read('supabase/migrations/20261030192018_attendance_session_auto_close.sql'),
 createSession:read('pages/api/attendance/create-session.js'),
 attendanceLifecycle:read('lib/attendance/sessionLifecycle.js'),
 closeSession:read('pages/api/attendance/close-session.js'),
 activeSession:read('pages/api/attendance/active-session.js'),
 sync:read('pages/api/attendance/sync.js'),
 visitor:read('pages/api/attendance/add-visitor.js'),
 correction:read('pages/api/attendance/aria-correction.js'),
 canonicalCare:read('lib/aria/canonicalCare.js'),
 attendanceUi:read('components/AttendanceModal.js'),
 layout:read('components/Layout.js'),
 fieldMode:read('lib/attendanceFieldMode.js'),
 attendanceProcessor:read('lib/aria/attendanceProcessor.js'),
  firstTimerService:read('lib/aria/firstTimerService.js'),
 eventProcessor:read('lib/aria/eventProcessor.js'),
 dailyQueue:read('lib/dailyQueue.js'),
 peopleIntelligence:read('lib/aria/peopleIntelligence.js'),
 attendanceIntelligence:read('lib/aria/attendanceIntelligence.js'),
 activationMigration:read('supabase/migrations/20261111180229_care_activation_after_saved_attendance.sql'),
 home:read('pages/index.js'),
 churchProfile:read('components/ChurchProfileTab.js')
};

assert.ok(files.registerMigration.includes("register_completeness text NOT NULL DEFAULT 'unconfirmed'")&&
  files.registerMigration.includes('attendance_register_events')&&
  files.registerMigration.includes('FORCE ROW LEVEL SECURITY')&&
  files.registerMigration.includes('BEFORE TRUNCATE ON public.attendance_register_events'),
  'register provenance and its append-only backend audit trail must remain in place');

assert.ok(files.autoCloseMigration.includes('auto_close_at timestamptz')&&
  files.autoCloseMigration.includes('attendance_session_roster')&&
  files.autoCloseMigration.includes('public.nyeocare_finalize_attendance_session')&&
  files.autoCloseMigration.includes('FOR UPDATE SKIP LOCKED')&&
  files.autoCloseMigration.includes("THEN 'auto_close'")&&
  files.autoCloseMigration.includes("'not_present'")&&
  files.autoCloseMigration.includes("cron.schedule(\n  'nyeocare-attendance-auto-close',\n  '1 second'")&&
  files.autoCloseMigration.includes("pgmq.send(\n        'nyeocare-attendance'"),
  'server-side deadline finalization must snapshot people, mark unmarked people not present, audit the closure, and enqueue normal processing');

assert.ok(files.createSession.includes("import { createAttendanceSession } from '../../../lib/attendance/sessionLifecycle'")&&
  files.createSession.includes('await createAttendanceSession({')&&
  files.attendanceLifecycle.includes('const absenceMeaningful = parameters.absence_meaningful === true;')&&
  files.attendanceLifecycle.includes('auto_close_at')&&
  files.attendanceLifecycle.includes("TIME '23:59'")&&
  files.attendanceLifecycle.includes('attendance_session_roster')&&
  files.attendanceLifecycle.includes("'session_start'"),
  'normal attendance and ARIA must use the canonical creator, persisting the optional care preference and roster deadline');
assert.ok(files.attendanceLifecycle.includes("ELSE started_at+INTERVAL '24 hours'")&&
  files.attendanceLifecycle.includes("LEAST(started_at+INTERVAL '24 hours',end_of_day)"),
  'the canonical creator must use the earlier of 24 hours after the start or 23:59 on the organization-local day');

assert.ok(files.closeSession.includes('finalizeAttendanceSession({')&&
  files.attendanceLifecycle.includes('nyeocare_finalize_attendance_session')&&
  files.attendanceLifecycle.includes('manual_confirmation')&&
  files.attendanceLifecycle.includes('enqueueAttendanceProcessing')&&
  files.closeSession.includes("await client.query('COMMIT')"),
  'manual confirmation must use the canonical transactional finalizer and durable queue publication');
assert.ok(files.activeSession.includes('auto_close_at')&&
  files.activeSession.includes('last_closed_session_id')&&
  files.activeSession.includes('organization_timezone'),
  'the active-session API must expose the deadline and identify a just-closed local session');

assert.ok(!files.attendanceUi.includes('Use verified non-observation for a care review in this event')&&
  files.attendanceUi.includes('const[absenceMeaningful,setAbsenceMeaningful]=useState(false)')&&
  files.attendanceUi.includes('absence_meaningful:absenceMeaningful===true')&&
  !files.attendanceUi.includes('Attendance-based care suggestions are paused')&&
  !files.attendanceUi.includes('ARIA works independently after you save')&&
  files.attendanceUi.includes('Give the session a clear name. You can close this screen at any time; attendance stays open for everyone until it is saved automatically or you choose to save it.')&&
  files.attendanceUi.includes("title={session?(session.name||'Live session'):'ATTENDANCE'}>{session?(session.name||'Live session'):'ATTENDANCE'}</h2>")&&
  files.attendanceUi.includes('session?compactViewport?sessionMobileH2:sessionH2:compactViewport?mobileCreationH2:creationH2')&&
  files.attendanceUi.includes('const creationH2=')&&
  files.attendanceUi.includes('const mobileCreationH2=')&&
  files.attendanceUi.includes('fontWeight:500')&&
  files.attendanceUi.includes('Create a session to begin taking attendance.')&&
  files.attendanceUi.includes('const creationIntro=')&&
  files.attendanceUi.includes('const mobileCreationIntro=')&&
  files.attendanceUi.includes('const sessionH2=')&&
  files.attendanceUi.includes('const sessionMobileH2=')&&
  !files.attendanceUi.includes('sessionNameText')&&
  files.attendanceUi.includes('<strong style={compactViewport?mobileCreateTitle:createTitle}>Create a session</strong>')&&
  files.attendanceUi.includes('const mobileSessionCreateBox=')&&
  files.attendanceUi.includes('const createAura=')&&
  files.attendanceUi.includes('const mobileCreateExplanation=')&&
  files.attendanceUi.includes('prefers-reduced-motion:reduce')&&
  files.attendanceUi.includes('Live for everyone · Auto-saves by')&&
  files.attendanceUi.includes("window.matchMedia('(max-width: 680px)')")&&
  files.attendanceUi.includes("height:'90vh'")&&
  files.attendanceUi.includes("width:'100vw'")&&
  files.attendanceUi.includes("background:'rgba(2,5,12,.36)'")&&
  files.attendanceUi.includes("height:90dvh!important")&&
  files.attendanceUi.includes("width:'94vw'")&&
  files.attendanceUi.includes('maxWidth:1120')&&
  files.attendanceUi.includes("borderRadius:30")&&
  files.attendanceUi.includes("padding:0,overflow:'hidden'")&&
  files.attendanceUi.includes('const mobileMarkButton=')&&
  files.attendanceUi.includes('minHeight:36')&&
  files.attendanceUi.includes('const mobileOfflineNotice=')&&
  files.attendanceUi.includes('Offline: Mark saved people. Record new visitors on the approved paper sheet and add them after reconnecting.')&&
  !files.attendanceUi.includes("session?.name||'Attendance'")&&
  !files.attendanceUi.includes('Register completeness')&&
  !files.attendanceUi.includes('registerCompleteness')&&
  !files.attendanceUi.includes('registerSource')&&
  files.attendanceUi.includes('Save attendance?')&&
  files.attendanceUi.includes('Have you finished marking everyone who attended? Anyone not marked Present will be marked absent for this event.')&&
  files.attendanceUi.includes('Yes, save attendance')&&
  files.attendanceUi.includes('onClick={()=>setShowFinishConfirm(false)}'),
  'the attendance creation screen must keep its session explanation, hide internal care/ARIA copy and duplicate title, and preserve attendance-save behavior');
assert.ok(files.attendanceUi.includes("const mark=async(id,isMarked)=>")&&
  files.attendanceUi.includes("if(!session||session.status!=='active'||closing)return")&&
  files.attendanceUi.includes("onClick={()=>mark(p.id,Boolean(p.marked))}")&&
  files.attendanceUi.includes("onClick={discard}"),
  'present toggles and the existing discard flow must remain available on live sessions');

assert.ok(files.attendanceUi.includes("const[markingIdsState,setMarkingIdsState]=useState(()=>new Set());")&&
  files.attendanceUi.includes("const markKey=String(id),now=Date.now();")&&
  files.attendanceUi.includes("cooldownUntil>now||markingIds.current.has(markKey)")&&
  files.attendanceUi.includes("setMarkingIdsState(current=>new Set(current).add(markKey));")&&
  files.attendanceUi.includes("disabled={closing||session.status!=='active'||isMarking}")&&
  files.attendanceUi.includes("{isMarking?'Saving…':p.marked?'✓ Present':'Mark present'}")&&
  files.attendanceUi.includes("void removeFieldMutation(session.session_id,session.user_id,id).then(()=>refreshFieldPending(session.session_id)).catch(()=>{});"),
  'attendance marks must show immediate pending feedback, reject accidental repeat taps and release after the server confirms');
assert.ok(files.attendanceUi.includes("String(query||'').trim()?localRosterSearch(fieldRoster,query,Number.MAX_SAFE_INTEGER):fieldRoster")&&
  files.attendanceUi.includes("String(query||'').trim()?localRosterSearch(attendanceSectionPeople,query,Number.MAX_SAFE_INTEGER):attendanceSectionPeople"),
  'the full roster must not be rescanned for a text search when the search is empty');
assert.ok(files.attendanceUi.includes("WebkitOverflowScrolling:'touch'")&&
  files.attendanceUi.includes("overscrollBehaviorY:'contain'")&&
  files.attendanceUi.includes("touchAction:'pan-y'")&&
  files.attendanceUi.includes("const applyConfirmedRosterMark=(id,presentValue)=>"),
  'attendance roster scrolling must be native and expensive full-roster updates must wait for confirmed persistence');
assert.ok(files.layout.includes('button,button *,[role="button"],[role="button"] *{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}'),
  'button labels must not be selectable while normal page text remains selectable');

assert.ok(files.visitor.includes('attendance_session_roster')&&
  files.visitor.includes('attendance_visitor'),
  'visitors added during a live event must join the session roster snapshot');
assert.ok(files.fieldMode.includes("data.attendance_closed===true")&&
  files.fieldMode.includes('needsAdminVerification')&&
  !files.fieldMode.includes('client_updated_at'),
  'offline marks must remain local and ask for an admin after a session has already closed; browser timestamps must not override a closed record');
assert.ok(files.sync.includes("session.status === 'closed'")&&
  files.sync.includes('requires_admin_verification: true')&&
  files.sync.includes('An owner or admin must verify any later attendance correction through ARIA')&&
  !files.sync.includes('auto_reconcile'),
  'offline sync must never silently rewrite an auto-finalized attendance record');
assert.ok(files.correction.includes('withAdmin')&&
  files.correction.includes('verified!==true')&&
  files.correction.includes("source='admin_correction'")&&
  files.correction.includes('attendance_register_events'),
  'later attendance corrections must require an admin and an explicit human verification');
assert.ok(files.home.includes('attendanceDecision!==null')&&
  files.home.includes('Please verify this against what you know')&&
  files.home.includes('verified:true')&&
  files.home.includes('Yes, I verify they attended'),
  'ARIA must ask an administrator to verify before changing a saved attendance record');

assert.ok(files.correction.includes("COALESCE(action_metadata->>'first_visit_required','false')<>'true'")&&
  files.correction.includes('onlyLinkedQueueItems:true')&&
  files.canonicalCare.includes('if(onlyLinkedQueueItems)')&&
  files.canonicalCare.includes('source_id=ANY($2::text[])'),
  'correcting attendance must not dismiss an unrelated first-visit care task');

assert.ok(files.attendanceProcessor.includes('ATTENDANCE_CARE_FOLLOW_UP_ENABLED = false')&&
  files.attendanceProcessor.includes("skipped:'attendance_care_follow_up_paused'")&&
  files.attendanceProcessor.includes("import { createFirstTimerJourneys } from './firstTimerService'")&&
  files.attendanceProcessor.includes('createFirstTimerJourneys(sessionId,orgId)')&&
  !files.attendanceProcessor.includes('createFirstVisitFollowUps')&&
  files.attendanceProcessor.includes('async function createReturnSignals(sessionId,orgId) {')&&
  files.attendanceProcessor.includes('if(!ATTENDANCE_CARE_FOLLOW_UP_ENABLED)return {returning:0,actions:0,skipped:\'attendance_care_follow_up_paused\'};'),
  'attendance-derived absence and return follow-ups must stay paused while first-timer care uses the new confirmed-attendance journey');
const observationMap=files.eventProcessor.match(/const OBSERVATION_MAP=\{([\s\S]*?)\n\};/)?.[1]||'';
assert.ok(!/^\s*PERSON_CREATED\s*:/m.test(observationMap)&&
  /^\s*PARTICIPATION_CONFIRMED\s*:/m.test(observationMap)&&
  files.eventProcessor.includes("['PERSON_CREATED','PERSON_UPDATED','PARTICIPATION_CONFIRMED'"),
  'creating a People record must not activate actionable care; saved participation still emits its own event');
assert.ok(files.dailyQueue.includes("o.type='NEW_PERSON'")&&
  files.dailyQueue.includes("created_event.type='PERSON_CREATED'")&&
  files.dailyQueue.includes("created_event.id::text=o.metadata->>'source_event_id'"),
  'the daily queue must suppress legacy and replayed person-created welcome signals');
assert.ok(files.peopleIntelligence.includes("if(type==='visitor'&&count===0)return{action:null")&&
  files.peopleIntelligence.includes('An automatic first-visit care suggestion waits until attendance is saved.'),
  'a visitor with no confirmed participation must not receive an automatic welcome action');
assert.ok(files.attendanceIntelligence.includes('WHEN participation_count=0 THEN NULL')&&
  !files.attendanceIntelligence.includes("WHEN participation_count=0 THEN 'welcome_and_onboard'"),
  'attendance intelligence must not suggest first-visit work with zero confirmed participation');
assert.ok(files.firstTimerService.includes("FROM sessions WHERE id=$1 AND organization_id=$2 AND status='closed'")&&
  files.firstTimerService.includes("pr.participation_type='attendance'")&&
  files.firstTimerService.includes('ar.present=true AND ar.confirmed=true')&&
  files.firstTimerService.includes("lower(BTRIM(COALESCE(p.type,'')))='visitor'")&&
  files.firstTimerService.includes('NOT EXISTS'),
  'first-timer attention must derive from a closed session and confirmed first visitor participation');
assert.ok(files.attendanceUi.includes("publishDataChange('attendance',{saved:true,session_id:session.session_id})"),
  'Home refresh must publish the saved flag only after the server confirms attendance save');
assert.ok(files.activationMigration.includes("e.type='PERSON_CREATED'")&&
  files.activationMigration.includes("o.type='NEW_PERSON'")&&
  files.activationMigration.includes("status='dismissed'")&&
  files.activationMigration.includes('UPDATE public.aria_observations')&&
  files.activationMigration.includes('UPDATE public.people_intelligence')&&
  files.activationMigration.includes('UPDATE public.aria_person_state'),
  'the one-time cleanup must resolve machine-generated signals and remove zero-participation welcome projections');
assert.ok(!files.churchProfile.includes('Allow register-based attendance reviews')&&
  files.churchProfile.includes('Require first-visit follow-up'),
  'the obsolete attendance-care toggle must be removed without removing first-visit care settings');

const attendancePeopleApi=read('pages/api/attendance/people.js');
const attendanceFieldChangesApi=read('pages/api/attendance/field-changes.js');
assert.ok(attendancePeopleApi.includes('p.phone,p.type,p.attendance_group,\n         COALESCE(ar.present,false) marked,'),
  'the attendance roster SELECT must keep every projected column comma-separated');
const deltaQueryStart=attendanceFieldChangesApi.indexOf('const created = await pool.query(');
const deltaQueryEnd=attendanceFieldChangesApi.indexOf('\n      );',deltaQueryStart);
assert.ok(deltaQueryStart>=0&&deltaQueryEnd>deltaQueryStart,
  'incremental people sync query must remain present and parseable');
const deltaQueryBlock=attendanceFieldChangesApi.slice(deltaQueryStart,deltaQueryEnd);
assert.ok(deltaQueryBlock.includes('AND p.updated_at >= $2::timestamptz')&&
  deltaQueryBlock.includes('AND p.updated_at <= $3::timestamptz')&&
  deltaQueryBlock.includes('[orgId, since, cursor]')&&
  !deltaQueryBlock.includes('$4')&&!deltaQueryBlock.includes('$5'),
  'incremental people sync must use contiguous, fully bound parameters for the server-issued cursor window');

console.log('[ATTENDANCE FLOW] Simple UI, server deadline, roster finalization, admin verification, offline protection and care separation passed.');
