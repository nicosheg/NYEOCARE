// scripts/follow-up-policy-regression.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  DEFAULT_FOLLOW_UP_POLICY,
  normalizeFollowUpPolicy,
  isRoutineFollowUpEligible
} from '../lib/aria/followUpPolicy.js';

const read = path => fs.readFileSync(path, 'utf8');
const policy = read('lib/aria/followUpPolicy.js');
const serviceIdentity = read('lib/aria/serviceIdentity.js');
const attendance = read('lib/aria/attendanceProcessor.js');
const eventProcessor = read('lib/aria/eventProcessor.js');
const careEngine = read('lib/aria/careEngine.js');
const queue = read('lib/dailyQueue.js');
const briefing = read('pages/api/daily-briefing/latest.js');
const onboarding = read('pages/api/onboarding.js');
const profile = read('components/ChurchProfileTab.js');
const home = read('pages/index.js');
const attendanceModal = read('components/AttendanceModal.js');
const inAttendanceWelcome = read('pages/api/attendance/first-visit-welcome.js');
const attendancePeople = read('pages/api/attendance/people.js');
const attendanceFieldRoster = read('pages/api/attendance/field-roster.js');
const homeBootstrap = read('pages/api/home/bootstrap.js');
const completion = read('pages/api/daily-queue/complete-follow-up.js');
const personState = read('lib/aria/stateManager.js');
const directorState = read('lib/aria/director.js');
const directorEngine = read('lib/aria/directorEngine.js');
const temporal = read('lib/aria/temporalEngine.js');
const recommendationEngine = read('lib/aria/recommendationEngine.js');
const canonicalCare = read('lib/aria/canonicalCare.js');
const defer = read('pages/api/daily-queue/defer.js');

const now = new Date('2026-10-23T10:00:00.000Z');
const daysAgo = days => new Date(now.getTime() - days * 86400000);

assert.deepEqual(DEFAULT_FOLLOW_UP_POLICY, {
  firstVisitFollowUpRequired: true,
  attendancePatternFollowUpEnabled: false,
  firstVisitDueHours: 24,
  routineCooldownDays: 7,
  noResponseCooldownDays: 14,
  maxRoutineContactsPer30Days: 2,
  workerDailyCapacity: 5
}, 'default policy must make first-visit disposition compulsory while keeping contact frequency modest');

assert.deepEqual(normalizeFollowUpPolicy({
  firstVisitDueHours: 1000,
  routineCooldownDays: 0,
  noResponseCooldownDays: 2,
  maxRoutineContactsPer30Days: 100,
  workerDailyCapacity: -4
}), {
  firstVisitFollowUpRequired: true,
  attendancePatternFollowUpEnabled: false,
  firstVisitDueHours: 72,
  routineCooldownDays: 3,
  noResponseCooldownDays: 7,
  maxRoutineContactsPer30Days: 8,
  workerDailyCapacity: 1
}, 'policy values must be bounded before storage or scheduling');

assert.equal(normalizeFollowUpPolicy({}).attendancePatternFollowUpEnabled, false, 'attendance-pattern reviews must be opt-in by default');
assert.equal(normalizeFollowUpPolicy({ attendancePatternFollowUpEnabled: true }).attendancePatternFollowUpEnabled, true, 'an owner/admin can explicitly enable register-based reviews');
assert.equal(normalizeFollowUpPolicy({ attendancePatternFollowUpEnabled: false }).attendancePatternFollowUpEnabled, false, 'an organization must be able to opt out of attendance-pattern follow-up');
assert.equal(isRoutineFollowUpEligible({ now }).allowed, true, 'no prior outreach should be eligible');
assert.equal(isRoutineFollowUpEligible({ now, lastOutboundAt: daysAgo(3) }).reason, 'routine_cooldown');
assert.equal(isRoutineFollowUpEligible({ now, lastFeedbackType: 'no_response', lastFeedbackAt: daysAgo(10) }).reason, 'no_response_cooldown');
assert.equal(isRoutineFollowUpEligible({ now, lastFeedbackType: 'positive', lastFeedbackAt: daysAgo(2), lastNoResponseAt: daysAgo(10) }).reason, 'no_response_cooldown', 'a newer unrelated feedback item must not erase the no-response quiet period');
assert.equal(isRoutineFollowUpEligible({ now, lastFeedbackType: 'no_response', lastFeedbackAt: daysAgo(15) }).allowed, true, 'a quiet period should expire instead of suppressing contact forever');
assert.equal(isRoutineFollowUpEligible({ now, contactCount30d: 2 }).reason, 'monthly_contact_limit');
assert.equal(isRoutineFollowUpEligible({ now, doNotContact: true }).reason, 'do_not_contact');

assert.ok(serviceIdentity.includes("!~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'") &&
  serviceIdentity.includes("ELSE COALESCE(\${alias}.name,'')"),
  'opaque service UUIDs must fall back to the session name so different services do not share attendance histories');

assert.ok(attendanceModal.includes("onClick={()=>addVisitor()}") &&
  attendanceModal.includes('const reviewPayload=') &&
  attendanceModal.includes('identity_review:reviewPayload') &&
  !attendanceModal.includes('recordFirstVisitWelcome') &&
  !attendanceModal.includes('Welcomed in person'),
  'Add Visitor must preserve the current identity flow while preventing React click events from entering JSON payloads and retiring the old welcome action');
assert.ok(attendance.includes('createFirstTimerJourneys(sessionId,orgId)') &&
  !attendance.includes('createFirstVisitFollowUps') &&
  !attendance.includes('firstVisitFollowUps'),
  'confirmed attendance must create the new event-backed journey, not the old first-visit action');
assert.ok(inAttendanceWelcome.includes("status(410)") && inAttendanceWelcome.includes('FIRST_TIMER_FLOW_REPLACED'),
  'the old in-attendance first-timer endpoint must be retired');
assert.ok(!attendancePeople.includes('first_visit_welcome_recorded') &&
  !attendanceFieldRoster.includes('first_visit_welcome_recorded'),
  'online and offline attendance rosters must not expose the retired welcome state');
assert.ok(attendance.includes("participation_type='attendance'") &&
  attendance.includes('ar.present=true AND ar.confirmed=true'),
  'new first-timer attention remains behind the durable saved-attendance boundary');

const eventPolicy = eventProcessor.slice(eventProcessor.indexOf(' const policy={'), eventProcessor.indexOf('}[event.type];', eventProcessor.indexOf(' const policy={')));
assert.ok(!eventPolicy.includes('PERSON_CREATED:'), 'creating or importing a person must not itself count as a visit or trigger a welcome follow-up');
assert.ok(!careEngine.includes("welcome_and_onboard:{type:'SEND_MESSAGE'"), 'generic care-cycle recommendations must not recreate a first-time welcome merely because a person record exists');

assert.ok(careEngine.includes("MAX(observed_at) last_no_response_at") && careEngine.includes('lastNoResponseAt:state.last_no_response_at'),
  'the routine contact limiter must preserve a no-response quiet period independently of the latest unrelated feedback');

assert.ok(careEngine.includes('isRoutineFollowUpEligible') &&
  careEngine.includes("kind='other' AND metadata->>'do_not_contact'='true'") &&
  careEngine.includes("metadata->>'superseded_at' IS NULL") &&
  careEngine.includes('routineEligible.has'),
  'routine care opportunities must respect recent contact, response history and contact suppression');

assert.ok(onboarding.includes("action==='save_follow_up_policy'") &&
  onboarding.includes("['owner','admin'].includes(req.user.role)") &&
  onboarding.includes("follow_up_policy"),
  'organization follow-up policy must be persisted under owner/admin control');
assert.ok(profile.includes('Follow-up policy') &&
  profile.includes('firstVisitDueHours') &&
  !profile.includes('attendancePatternFollowUpEnabled') &&
  profile.includes('routineCooldownDays') &&
  profile.includes('workerDailyCapacity'),
  'organization admins retain care policy controls, while the attendance-specific care switch stays out of the interface');

assert.ok(queue.includes("NOT IN('scan_review_required','new_person_welcome','first_session_check_in','care_first_check_in')")&&
  queue.includes("action_metadata->>'first_session'")&&
  queue.includes("action_metadata->>'first_visit_required'"),
  'historical first-session actions must not be regenerated or surfaced as a competing new first-timer workflow');
assert.ok(queue.includes("isRequiredFirstVisit(item)") &&
  queue.includes("mustBeVisibleToday") &&
  queue.includes("pickTodayOperator") &&
  queue.includes("escalationDue") &&
  queue.includes("first_visit_escalated_at") &&
  queue.includes("role IN('owner','admin','leader','worker','user')"),
  'required first-visit outcomes must be scheduled for today, capacity overflow must remain visible, and all valid active operator roles must be assignable');
assert.ok(queue.includes("requiredFollowUpCount") && queue.includes("capacityExceeded"),
  'the queue must expose mandatory follow-up count and capacity overflow to the operator UI');
assert.ok(queue.includes('meta.followUpPolicy.workerDailyCapacity') &&
  queue.includes("role IN('owner','admin','leader','worker','user')") &&
  queue.includes("m?.first_visit_required===true?100"),
  'the queue must distribute work across operators, honour capacity, and prioritize required first-visit outcomes');
assert.ok(briefing.includes("export {default} from '../home/bootstrap'") &&
  homeBootstrap.includes('capacityPerOperator:dailyQueue.capacityPerOperator||5') &&
  homeBootstrap.includes('capacityExceeded'),
  'ARIA Today must expose configured capacity and overflow through its single canonical bootstrap');

assert.ok(recommendationEngine.includes("COALESCE(action_metadata->>'first_visit_required','false')<>'true'") &&
  canonicalCare.includes("current.rows[0]?.action_metadata?.first_visit_required===true") &&
  attendance.includes("COALESCE(a.action_metadata->>'first_visit_required','false')<>'true'"),
  'required first-visit work must not be cancelled by generic reject/context-resolution routes or silently superseded when the person returns');

assert.ok(defer.includes("REQUIRED_FOLLOW_UP_CANNOT_DEFER") && defer.includes("409"),
  'the existing API retains non-deferrable handling for historical first-visit actions without generating new ones');
assert.ok(completion.includes("do_not_contact: { label: 'Person asked not to be contacted', feedbackType: 'new_information', sentiment: 'neutral' }"),
  'a no-contact preference must be learned as neutral preference context, not mislabelled as a negative relationship');
assert.ok(completion.includes("VALUES($1,$2,$3,'outbound','sent','Follow-up message',$4,$5::jsonb,$6,NOW(),NOW(),NOW())"),
  'follow-up communication history must preserve the actual contact channel rather than forcing every send into WhatsApp');

assert.ok(personState.includes("COALESCE(action_metadata->>'kind','')<>'new_person_welcome'") &&
  directorState.includes("COALESCE(action_metadata->>'kind','')<>'new_person_welcome'") &&
  directorEngine.includes("COALESCE(action_metadata->>'kind','')<>'new_person_welcome'") &&
  temporal.includes("COALESCE(a.action_metadata->>'kind','')<>'new_person_welcome'") &&
  recommendationEngine.includes("COALESCE(a.action_metadata->>'kind','')<>'new_person_welcome'"),
  'legacy welcome-on-record-entry proposals must not inflate live action counts, person state or pending work');

assert.ok(completion.includes("firstVisitRequired && row.action_metadata?.kind !== 'first_session_check_in'") &&
  completion.includes("routineKinds.has") &&
  completion.includes("status='completed'") &&
  completion.includes("'do_not_contact'") &&
  completion.includes("SET status='sent',occurred_at=NOW()") &&
  completion.includes("status='cancelled'") && completion.includes("cancellation_reason: outcome") &&
  completion.includes('learnFromFeedback'),
  'follow-up completion must validate first-visit or routine task, record contact attempts/outcomes, suppress opt-outs and feed ARIA learning');
assert.ok(home.includes('/api/daily-queue/complete-follow-up') &&
  home.includes('REQUIRED FIRST-VISIT OUTCOME') &&
  home.includes('!firstVisitRequired&&<>') && home.includes('OUTCOME DUE') &&
  home.includes('routineFollowUps.map') && home.includes('First-visit care comes first') &&
  home.includes('FOLLOW-UP OUTCOME') && home.includes("completeFirstVisit('message_sent')"),
  'the worker UI must require a true disposition and remove the easy Later escape for required first-visit work');
assert.ok(homeBootstrap.includes('requiredFollowUpItems') &&
  homeBootstrap.includes('requiredFollowUpCount') &&
  home.includes('capacityExceeded') &&
  home.includes('OVERDUE · ') &&
  home.includes('Required first-visit outcomes remain visible today'),
  'ARIA Today must surface required first-visit outcomes ahead of the ordinary item cap and explain unusual workload');

console.log('[FOLLOW-UP POLICY] policy, psychology guardrails, first-visit workflow and learning contracts passed.');
