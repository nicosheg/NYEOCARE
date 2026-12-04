// scripts/first-timer-experience-regression.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { classifyExplicitContactStatement, isContactPreferenceConflict } from '../lib/aria/contactEvidence.js';
import { getFirstTimerSensitiveSummary } from '../lib/aria/firstTimerEvidence.js';
import { isRetiredWelcomeProjection, sanitizeHomeBootstrap } from '../lib/aria/queueVisibility.js';

const read=path=>fs.readFileSync(path,'utf8');
const attendance=read('components/AttendanceModal.js');
const addVisitor=read('pages/api/attendance/add-visitor.js');
const attendanceProcessor=read('lib/aria/attendanceProcessor.js');
const oldWelcomeApi=read('pages/api/attendance/first-visit-welcome.js');
const service=read('lib/aria/firstTimerService.js');
const interpreter=read('lib/aria/firstTimerInterpreter.js');
const evidenceInterpreter=read('lib/aria/firstTimerEvidence.js');
const queue=read('components/FirstTimerAttentionQueue.js');
const person=read('pages/person/[id].js');
const home=read('components/WorkToday.js');
const homePage=read('pages/index.js');
const homeBootstrap=read('pages/api/home/bootstrap.js');
const queueVisibility=read('lib/aria/queueVisibility.js');
const leadership=read('components/CareLeadershipPanel.js');
const queueApi=read('pages/api/aria/first-timer.js');
const firstTimerApi=queueApi;
const dailyQueue=read('lib/dailyQueue.js');
const contactPreference=read('lib/aria/contactPreference.js');
const people=read('pages/api/attendance/people.js');
const fieldRoster=read('pages/api/attendance/field-roster.js');
const fieldChanges=read('pages/api/attendance/field-changes.js');
const permissionMigration=read('supabase/migrations/20261129082757_explicit_later_permission_supersedes_no_contact.sql');

const cases=[
  ['negative',"David said, don't call me. I'll reach out when I'm ready.",'declined'],
  ['negative','No calls please. I prefer to contact the church myself.','declined'],
  ['negative',"Please don't WhatsApp me after today.",'declined'],
  ['negative',"I don't want anyone contacting me.",'declined'],
  ['negative','I would prefer not to be contacted after today.','declined'],
  ['negative',"He said he doesn't want anyone calling.",'declined'],
  ['negative',"She said she doesn't want anybody texting her.",'declined'],
  ['negative','They asked us not to contact them again.','declined'],
  ['negative','The visitor said no follow-up, thank you.','declined'],
  ['negative','No need to call me about this.','declined'],
  ['negative','Please leave me alone; I will come around if I need help.','declined'],
  ['negative',"Don't reach out to me on WhatsApp.",'declined'],
  ['negative','Do not message me on this number.','declined'],
  ['negative',"I do not want follow-up calls.",'declined'],
  ['negative',"I won't appreciate calls or messages.",'declined'],
  ['negative','I am not comfortable being contacted by the church.','declined'],
  ['negative','We are not comfortable being called after the service.','declined'],
  ['negative',"The visitor told us that they wouldn't want anyone to call.",'declined'],
  ['negative','She asked that we do not contact her.','declined'],
  ['negative','He does not want anyone contacting him.','declined'],
  ['negative','No messages, please. I will reach out myself.','declined'],
  ['negative',"I'd rather not receive a follow-up text.",'declined'],
  ['negative','Please do not check in with me by phone.','declined'],
  ['negative','Not interested in being contacted after this visit.','declined'],
  ['negative','I do not mind if you do not call me.','unclear'],
  ['positive',"I'd appreciate someone checking on me.",'agreed'],
  ['positive',"I don't mind someone checking on me.",'agreed'],
  ['positive','Please call me tomorrow.','agreed'],
  ['positive','You can reach out to me after today.','agreed'],
  ['positive','Feel free to WhatsApp me.','agreed'],
  ['positive',"I'm happy for someone to contact me.",'agreed'],
  ['positive','He said the pastor may call him.','agreed'],
  ['positive','She asked someone to follow up with her.','agreed'],
  ['positive','I would like you to text me next week.','agreed'],
  ['positive','Yes, please reach out to me.','agreed'],
  ['positive','I am comfortable with someone checking in.','agreed'],
  ['positive','We are happy for someone to call us.','agreed'],
  ['positive',"David said you can contact him after the service.",'agreed'],
  ['positive','You can message me on WhatsApp.','agreed'],
  ['positive','I will appreciate a call from the church.','agreed'],
  ['positive','Someone can check on my family later.','agreed'],
  ['positive','Please contact me when the children ministry information is ready.','agreed'],
  ['positive','I would appreciate someone to follow up with me.','agreed'],
  ['positive','Okay, you can call me after work.','agreed'],
  ['positive','We would like someone to reach out to us.','agreed'],
  ['positive',"I don't mind receiving a message.",'agreed'],
  ['unclear','Maybe later, let me think about it.','not_stated'],
  ['unclear','Maybe later about follow-up.','unclear'],
  ['unclear','Not sure if someone can call yet.','unclear'],
  ['unclear',"I'm not sure yet.",'not_stated'],
  ['unclear',"We haven't asked him yet.",'not_stated'],
  ['unclear',"We haven't asked him about follow-up yet.",'not_asked'],
  ['unclear',"We haven't checked about follow-up yet.",'not_asked'],
  ['unclear','He said he may be free next Sunday.','not_stated'],
  ['unclear','She asked about the church WhatsApp group.','not_stated'],
  ['mixed',"He said don't call, but you can text me.",'conflict'],
  ['mixed','No calls please, but you can text me.','conflict']
];

assert.ok(cases.length>=50,'the interpretation safety fixture must contain at least 50 realistic interactions');
for(const [kind,note,expected] of cases) {
  assert.equal(classifyExplicitContactStatement(note),expected,kind+': '+note);
}
assert.equal(classifyExplicitContactStatement(''),'not_stated','an empty note is not contact evidence');
assert.equal(isContactPreferenceConflict("We haven't asked him yet.",'yes'),false,'a generic statement about not asking must not be mistaken for missing contact consent');
assert.equal(isContactPreferenceConflict("I'm not sure yet.",'yes'),false,'an unrelated incomplete note must not override a separately recorded explicit answer');
assert.equal(isContactPreferenceConflict('', 'yes'),false,'an explicit operator answer is valid when the note says nothing about contact');
assert.equal(isContactPreferenceConflict("We haven't asked him about follow-up yet.",'not_asked'),false,'contact-specific not-asked evidence must match the not-asked selection');
assert.equal(isContactPreferenceConflict("We haven't asked him about follow-up yet.",'yes'),true,'contact-specific not-asked evidence must not become contact permission');
assert.equal(isContactPreferenceConflict('Maybe later, let me think about it.','yes'),false,'unrelated timing language must not override a separately recorded answer');
assert.equal(isContactPreferenceConflict('Maybe later about follow-up.','not_asked'),false,'unclear contact evidence can be preserved as not asked');
assert.equal(isContactPreferenceConflict('Maybe later about follow-up.','yes'),true,'unclear contact evidence must not become permission');
assert.equal(isContactPreferenceConflict('He said he may be free next Sunday.','yes'),false,'unrelated context must not block an independently recorded answer');
assert.equal(isContactPreferenceConflict("He said don't call, but you can text me.",'yes'),true,'channel-specific mixed consent must be clarified before saving');
for(const [note,expected] of [
  ['No prayer request, thank you.',false],
  ["I don't need prayer.",false],
  ['Please pray for me.',true],
  ['Kindly remember us in your prayers.',true]
]) {
  assert.equal(getFirstTimerSensitiveSummary(note).prayer_request,expected,'prayer intent: '+note);
}
assert.equal(getFirstTimerSensitiveSummary('No prayer request, thank you.').restricted,false,
  'a clear prayer opt-out must not be escalated as a prayer request');
assert.equal(getFirstTimerSensitiveSummary('Prayer request: please pray for my son.').restricted,true,
  'a labelled prayer request must be held from the model');
assert.equal(getFirstTimerSensitiveSummary('No prayer request, but please pray for my son.').restricted,true,
  'a contradictory prayer statement must still be held from the model');
for(const [note,expected] of [
  ['No help is needed.',false],
  ["I don't need any support.",false],
  ['Please help me with this.',true],
  ['We would appreciate some assistance.',true]
]) {
  assert.equal(getFirstTimerSensitiveSummary(note).support_request,expected,'support intent: '+note);
}
assert.equal(getFirstTimerSensitiveSummary("I don't need support, but please help me.").support_conflict,true,
  'contradictory support language must be flagged for human clarification');
assert.ok(interpreter.includes('sensitiveSummary.support_conflict')&&
  interpreter.includes("&&sensitiveSummary.support_request"),
  'contradictory support notes must not be sent to the model, and a support label requires deterministic explicit support evidence');
assert.ok(interpreter.indexOf('if (sensitiveSummary.restricted)')<interpreter.indexOf('if (sensitiveSummary.support_conflict)'),
  'sensitive-note protection must take precedence over ordinary support-contradiction handling');
assert.equal(getFirstTimerSensitiveSummary('You can reach me at nicholas@example.com').restricted,true,
  'email addresses must force restricted human review');
assert.equal(getFirstTimerSensitiveSummary('Please call 08031234567').restricted,true,
  'Nigerian phone numbers must force restricted human review');
assert.equal(getFirstTimerSensitiveSummary("He said don't call, but you can text me.").restricted,false,
  'contact-preference language alone is not a sensitive-note category');
assert.equal(getFirstTimerSensitiveSummary('I need prayers for my family.').prayer_request,true,
  'plural prayer requests must be recognized in ordinary Nigerian English');
for(const note of [
  'I want prayers for my family.',
  'Please include me in your prayers.',
  'Prayer for my job search, please.',
  'We would like the church to pray for us.'
]) {
  assert.equal(getFirstTimerSensitiveSummary(note).restricted,true,'prayer requests must stay out of the model: '+note);
}
assert.equal(getFirstTimerSensitiveSummary('I want to join the prayer team.').restricted,false,
  'ordinary ministry interests mentioning prayer must remain interpretable');
const contradictoryPrayer=getFirstTimerSensitiveSummary('No prayer request, but please pray for my son.');
assert.equal(contradictoryPrayer.restricted,true,'contradictory prayer notes must still be held away from the AI model');
assert.equal(contradictoryPrayer.prayer_request,false,'ARIA must not choose a side in contradictory prayer evidence');
assert.equal(contradictoryPrayer.prayer_conflict,true,'conflicting prayer evidence must remain explicit for a human reviewer');
assert.ok(interpreter.includes('sensitiveSummary.prayer_sensitive'),'the interpreter must route any positive prayer evidence to restricted human review');
for(const note of [
  'My father passed away last month.',
  'My mum is sick and needs treatment.',
  'I lost my job and cannot pay rent.',
  'I live at 14 Allen Avenue.',
  'My BVN is 12345678901.'
]) {
  assert.equal(getFirstTimerSensitiveSummary(note).restricted,true,'sensitive personal data must stay out of the model: '+note);
}
assert.ok(service.includes('isContactPreferenceConflict')&&service.includes('FIRST_TIMER_CONTACT_CONFLICT'),
  'ambiguous and contradictory contact evidence must block preference saves pending clarification');
assert.ok(!queue.includes("This is already known. I don't need to ask again."),
  'Step 1 must not add an unapproved third question');
assert.ok(firstTimerApi.includes("Cache-Control','private, no-store"),'first-timer API data must not be cached');

assert.ok(attendance.includes("onClick={()=>addVisitor()}"),
  'the Add Visitor save button must not pass a React event object into addVisitor');
assert.ok(attendance.includes('const reviewPayload=')&&attendance.includes('identity_review:reviewPayload'),
  'identity review request data must be validated and serializable before JSON.stringify');
assert.ok(attendance.includes('/api/attendance/add-visitor')&&attendance.includes('full_name:fullName')&&
  attendance.includes('phone:rawPhone||null')&&attendance.includes('contact_consent:visitorContactConsent'),
  'the existing add-person process, optional phone and explicit phone-storage consent remain intact');
assert.ok(!attendance.includes('recordFirstVisitWelcome')&&!attendance.includes('Welcomed in person')&&
  !attendance.includes('first_visit_welcome_recorded'),
  'the old attendance-row first-timer action must be completely removed');
assert.ok(!addVisitor.includes('first_visit_candidate')&&!addVisitor.includes('first_visit_welcome_recorded'),
  'adding a visitor must remain identity creation only, without old first-timer response flags');

assert.ok(attendanceProcessor.includes("createFirstTimerJourneys(sessionId,orgId)")&&
  !attendanceProcessor.includes('createFirstVisitFollowUps')&&!attendanceProcessor.includes('firstVisitFollowUps'),
  'only the new post-save confirmed-attendance journey producer may create first-timer attention');
assert.ok(oldWelcomeApi.includes('status(410)')&&oldWelcomeApi.includes('FIRST_TIMER_FLOW_REPLACED'),
  'the old first-visit welcome endpoint must not continue writing a parallel outcome');
assert.ok(people.includes('first_visit_welcome_recorded')===false&&
  fieldRoster.includes('first_visit_welcome_recorded')===false&&
  fieldChanges.includes('first_visit_welcome_recorded')===false,
  'online and Field Mode rosters must not carry the retired welcome state');

assert.ok(service.includes("type: 'FIRST_TIMER_WELCOME_CREATED'")&&
  service.includes("participation_type='attendance'")&&
  service.includes('ar.present=true AND ar.confirmed=true')&&
  service.includes('NOT EXISTS')&&service.includes('first-timer-welcome:'),
  'a journey must be created once, only after a closed session has confirmed first participation');
assert.ok(/type:\s*'FIRST_TIMER_STEP_RECORDED'/.test(service)&&
  service.includes('first-timer-step:')&&service.includes('request_fingerprint'),
  'each step must be auditable and idempotent');
assert.ok(service.includes("NOW()+INTERVAL '3 minutes'")&&
  service.includes('FIRST_TIMER_STEP_CLAIM_TAKEN_OVER')&&
  service.includes('FIRST_TIMER_STEP_CLAIMED'),
  'coordination must use expiring, transferable claims, not permanent ownership');
assert.ok(service.includes('activeOperatorSuggestions')&&
  service.includes("NOW()-INTERVAL '15 minutes'")&&
  service.includes("l.route NOT IN(")&&service.includes("'/api/diagnostics/client-error'")&&
  service.includes("'/api/attendance/active-session'")&&
  service.includes('suggested_operator_id'),
  'fair suggested attention must use recent meaningful app activity, excluding background telemetry and polling rather than log-in presence');
assert.ok(!service.includes('INSERT INTO aria_actions')&&!service.includes('aria_daily_queue_items')&&!service.includes('CREATE TABLE'),
  'the welcome workflow must not create parallel responsibilities, queue tables or visitor tables');
assert.ok(service.includes('privacyClass:')&&service.includes('FIRST_TIMER_PRIVATE_NOTE_RECORDED')&&service.includes('FIRST_TIMER_CONTACT_CONFLICT')&&
  service.includes("privacyClass: 'restricted'")&&service.includes('FIRST_TIMER_CONTACT_CONFLICT'),
  'private notes, interpretation and contact contradictions must be protected');
assert.ok(!service.includes("evidenceKind:'derived'")&&
  service.includes("evidenceKind:'human_report'")&&service.includes("evidenceKind:'inference'")&&
  service.includes("verificationStatus:'inferred'"),
  'first-timer event provenance must use the database-allowed evidence and verification enums');
assert.ok(!evidenceInterpreter.includes("prayerSensitive=prayerPositive&&!prayerNegative"),
  'a positive prayer signal cannot be sent to the model merely because the note also contains a denial');
assert.ok(service.includes("'superseded_by_explicit_permission_event_id'")&&
  service.includes("'superseded_by_first_timer_step_event_id'")&&
  service.includes("'later_explicit_visitor_permission'"),
  'a later explicit yes must audit which immutable preference and step events superseded the old restriction');
assert.ok(permissionMigration.includes("metadata->>'superseded_at' IS NULL")&&
  permissionMigration.includes("Outbound communication blocked: this person has a do-not-contact restriction"),
  'the database communication guard must continue blocking every active unsuperseded opt-out');
assert.ok(permissionMigration.includes("CREATE OR REPLACE FUNCTION private.block_outbound_when_do_not_contact()")&&
  !permissionMigration.includes('DROP TRIGGER')&&!permissionMigration.includes('DROP TABLE'),
  'the permission change must update the existing guard without replacing tables or removing its trigger');
assert.ok(service.includes('persistDoNotContact')&&service.includes("contactPreference==='yes'")&&
  service.includes("contactPreference==='no'")&&service.includes("contactPreference==='not_asked'")&&
  service.includes('FIRST_TIMER_EXPLICIT_PERMISSION_CANNOT_BE_ERASED')&&
  service.includes('nyeocare:do-not-contact:')&&
  contactPreference.includes("row?.source==='first_timer_welcome'")&&
  contactPreference.includes("row?.metadata?.permission_source==='explicit_visitor_response_recorded_by_operator'"),
  'explicit consent updates must serialize with opt-outs; only later explicit visitor permission can supersede a prior restriction');
assert.ok(service.includes('supersedesEventId:previousOptOut?.id||null')&&
  service.includes("'superseded_by_explicit_permission_event_id'")&&
  service.includes("'superseded_by_first_timer_step_event_id'")&&
  service.includes("metadata->>'superseded_at' IS NULL")&&
  service.includes('if(!preferenceEventId)throw new Error'),
  'later explicit visitor permission must link to the prior opt-out and supersede active context only after the immutable permission event is verified');
assert.ok(service.includes("consentStatus:'granted'")&&service.includes("consentStatus:'declined'"),
  'explicit yes/no contact answers must be stored with the correct canonical consent status');
assert.ok(service.includes("lockKey(organizationId,journeyId,'journey-write')")&&
  service.includes("isContactPreferenceConflict(safeNote,savedPreference)"),
  'saving either step must serialize cross-step consent checks and reject a note that contradicts an already saved preference');
assert.ok(interpreter.includes('generateText')&&interpreter.includes('sensitiveSummary.restricted')&&
  evidenceInterpreter.includes('sensitivePattern.test(source)')&&interpreter.includes('note_sent_to_model: false')&&
  interpreter.includes('Nigerian English')&&interpreter.includes('exact source substring'),
  'AI interpretation must preserve evidence, keep sensitive notes out of the model, and support Nigerian English');
assert.ok(interpreter.includes("note_sent_to_model: null")&&interpreter.includes("note_submission_status: 'attempted_delivery_unknown'"),
  'a provider error after submission begins must not be falsely recorded as proof the note was never sent');
assert.ok(interpreter.includes('source.includes(quote)')&&!interpreter.includes('source.toLowerCase().includes(quote.toLowerCase())')&&
  interpreter.includes("hasEvidence('personal_context','context')")&&
  interpreter.includes("hasEvidence('interests','interest')")&&
  interpreter.includes('evidenceMissing'),
  'every AI-derived insight must be linked to an exact source quote; ungrounded fields are withheld');
assert.ok(attendance.includes('const addVisitor=async(identityReview=null)=>')&&
  attendance.includes('onClick={()=>addVisitor()}')&&
  !/onClick=\\{addVisitor\\}/.test(attendance)&&
  attendance.includes('body:JSON.stringify({session_id:session.session_id,request_id:requestId,full_name:fullName'),
  'the existing add-visitor action must not serialize a React click event into the request (circular HTMLButtonElement regression)');
assert.ok(addVisitor.includes('request_id')&&addVisitor.includes('contact_consent')&&
  addVisitor.includes('identity_review')&&addVisitor.includes("type:'visitor'"),
  'visitor creation must continue using the existing authenticated, consent-aware, idempotent People creation path');
assert.ok(queueApi.includes('withOrg')&&queueApi.includes('isOrganizationOperator')&&
  queueApi.includes('listFirstTimerJourneys')&&queueApi.includes('claimFirstTimerStep')&&
  queueApi.includes('saveFirstTimerStep'),
  'the first-timer API must enforce authenticated organisation-scoped operator access');
assert.ok(queue.includes('ARIA · FIRST-TIMER CARE')&&queue.includes('STEP 1')&&queue.includes('STEP 2')&&
  queue.includes('Just visiting')&&queue.includes('Exploring the church')&&
  queue.includes('Looking for a church to belong to')&&queue.includes('Invited by someone')&&
  queue.includes('Other / not sure')&&queue.includes('Prefer not to say')&&
  queue.includes('Anything else worth remembering?')&&queue.includes('Done — continue')&&
  queue.includes("We haven't asked yet.")&&queue.includes('Back to ARIA Today'),
  'the Person Journey detail screen must preserve the approved two-step conversation with optional notes and the three contact states');
assert.ok(queue.includes('dismissed')&&queue.includes('History')&&
  queue.includes('ftNotificationList')&&queue.includes('ftVisitorNotification')&&
  queue.includes('ftStackFront')&&queue.includes('ftStackLayer-1')&&
  queue.includes('items.length>2')&&queue.includes('Both steps save independently')&&
  queue.includes('No follow-up is created or sent automatically'),
  'the canonical ARIA Today queue must retain the layered iPhone-style stack and an individually actionable scroll-expanded visitor list');
assert.ok(queue.includes('ModalPortal')&&queue.includes('ftArrivalToast')&&
  queue.includes('setTimeout(()=>setToastNotification(null),10000)')&&
  queue.includes('nyeocare:first-timer-arrival:')&&
  queue.includes('initialQueueLoaded')&&
  queue.includes('initialQueueLoaded.current=true')&&
  queue.includes('Math.abs(dx)>42||dy < -34')&&
  queue.includes('aria-label="Dismiss notification"'),
  'only arrivals after the first queue hydration may produce a one-time, swipe-dismissible 10-second toast; existing visitors remain in the persistent inline queue');
assert.ok(queue.includes("selected.step1?.status==='dismissed'")&&
  queue.includes("selected.step2?.status==='dismissed'")&&
  queue.includes("selected.step2?.status==='completed'?'Update preference':'Save preference'")&&
  queue.includes("selected.step1?.status==='completed'?'Update understanding'")&&
  service.includes("lockKey(organizationId,journeyId,'journey-write')")&&
  service.includes("FIRST_TIMER_CONTACT_CONFLICT"),
  'completed steps can be corrected with a new audit event, while cross-step consent writes are serialized and contradictions block saving');
assert.ok(queue.includes("preference===selected.step2?.contact_preference")&&
  queue.includes("note===(selected.note||'')")&&
  queue.includes('First recorded visit for {selected.person_name}'),
  'unchanged steps cannot create duplicate audit events and the UI does not claim the first-ever visit');
assert.ok(home.includes('FirstTimerAttentionQueue compact')&&leadership.includes('FirstTimerAttentionQueue'),
  'the shared cards must be integrated into ARIA Today and Team Care, not a new notification centre');
assert.equal(isRetiredWelcomeProjection({metadata:{first_session:true}}),true,
  'legacy first_session boolean markers must be suppressed');
assert.equal(isRetiredWelcomeProjection({metadata:{kind:'care_first_check_in'}}),true,
  'legacy care_first_check_in markers must be suppressed');
assert.equal(isRetiredWelcomeProjection({metadata:{},action_metadata:{kind:'care_first_check_in'}}),true,
  'an empty metadata object must not mask a legacy action_metadata marker');
assert.equal(isRetiredWelcomeProjection({payload:{metadata:{first_session:'true'}}}),true,
  'nested daily queue payload markers must be suppressed');
assert.equal(isRetiredWelcomeProjection({payload:{action_metadata:{first_visit_required:true}}}),true,
  'nested first-visit-required payload markers must be suppressed');
assert.equal(isRetiredWelcomeProjection({task_kind:'follow_up',metadata:{kind:'manual_care_responsibility'}}),false,
  'ordinary manual care responsibilities must remain visible');
// Exercise the same sanitization boundary used for cache hits and fresh Home responses.
const legacyHomeCard={id:'legacy-first-visit',task_kind:'follow_up',metadata:{first_session:true}};
const ordinaryCareCard={id:'ordinary-care',task_kind:'action',metadata:{kind:'manual_care_responsibility'}};
const sanitizedHome=sanitizeHomeBootstrap({
  queue:{todayCount:2,items:[legacyHomeCard,ordinaryCareCard]},
  briefing:{items:[legacyHomeCard,ordinaryCareCard]},
  categories:{follow_up:[legacyHomeCard],care:[ordinaryCareCard]}
});
assert.deepEqual(sanitizedHome.queue.items,[ordinaryCareCard],
  'the cache sanitizer must remove stale first-visit queue cards before they render');
assert.equal(sanitizedHome.queue.todayCount,1,
  'the Home queue count must be corrected when a stale cached card is removed');
assert.deepEqual(sanitizedHome.briefing.items,[ordinaryCareCard],
  'the same sanitizer must remove stale first-visit cards from the briefing surface');
assert.deepEqual(sanitizedHome.categories.follow_up,[],
  'category projections must not reintroduce a retired first-timer card');
assert.deepEqual(sanitizedHome.categories.care,[ordinaryCareCard],
  'ordinary care responsibilities must survive Home payload sanitization');
assert.ok(isRetiredWelcomeProjection({metadata:{kind:'new_person_welcome'}})&&
  isRetiredWelcomeProjection({metadata:{kind:'first_session_check_in'}})&&
  isRetiredWelcomeProjection({task_kind:'follow_up',metadata:{first_visit_required:true}})&&
  isRetiredWelcomeProjection({label:'WELCOME'})&&
  isRetiredWelcomeProjection({draft_action_type:'welcome_and_onboard'})&&
  !isRetiredWelcomeProjection({task_kind:'follow_up',metadata:{kind:'manual_care_responsibility'}}),
  'all known retired first-visit projections are hidden without hiding ordinary care responsibilities');
assert.ok(home.includes('rawItems.filter(item=>!isRetiredWelcomeProjection(item))')&&
  homePage.includes('isRetiredWelcomeProjection(item)'),
  'cached legacy welcome projections must never render as current first-timer work');
assert.ok(homePage.includes('sanitizeHomeBootstrap')&&
  homePage.includes('const next=sanitizeHomeBootstrap(await response.json())')&&
  homePage.includes('const cached=sanitizeHomeBootstrap(cachedRaw)'),
  'both cached and fresh homepage payloads must be sanitized before rendering or caching');
assert.ok(homePage.includes("home:bootstrap:v4:")&&
  homePage.includes("'home:bootstrap:v3:'+session.user.id")&&
  homePage.includes('legacyCacheKeys.forEach(clearCached)'),
  'all prior home bootstrap cache versions must be invalidated before the new cache is read');
assert.ok(homeBootstrap.includes('isRetiredWelcomeProjection')&&
  homeBootstrap.includes('queueItems.filter(item=>!isRetiredWelcomeProjection(item))')&&
  homeBootstrap.includes('(dailyQueue.candidateItems||queueItems).filter(item=>!isRetiredWelcomeProjection(item))'),
  'server Home bootstrap must remove retired first-timer projections from every queue source before returning data');
assert.ok(dailyQueue.includes("care_first_check_in")&&
  dailyQueue.includes("action_metadata->>'first_session'")&&
  dailyQueue.includes("action_metadata->>'first_visit_required'")&&
  dailyQueue.includes('if(isRetiredWelcomeProjection({metadata:m,action_metadata:m}))continue'),
  'daily queue source queries and projection building must reject every retired first-timer marker');
assert.ok(queue.includes('const requestSequence=useRef(0)')&&
  queue.includes('const sequence=++requestSequence.current')&&
  queue.includes('if(sequence!==requestSequence.current)return')&&
  queue.includes('sequence===requestSequence.current&&!silent'),
  'out-of-order first-timer refresh responses must not overwrite newer canonical queue state');
assert.ok(dailyQueue.includes("NOT IN('scan_review_required','new_person_welcome','first_session_check_in','care_first_check_in')")&&
  dailyQueue.includes("action_metadata->>'first_session'")&&
  dailyQueue.includes("action_metadata->>'first_visit_required'"),
  'legacy automatic first-session actions must not reappear in the shared queue');
assert.ok(contactPreference.includes('persistDoNotContact')&&contactPreference.includes('explicitLaterAllow'),
  'shared contact preference writes and later explicit permission changes must use one canonical writer');



assert.ok(queue.includes("const pendingRequestIds=useRef({})")&&
  queue.includes("const fingerprint=JSON.stringify(payload)")&&
  queue.includes("pending?.fingerprint===fingerprint?pending.id:makeRequestId()")&&
  queue.includes("delete pendingRequestIds.current[step]"),
  'a retry after an uncertain response must reuse the same idempotency key for unchanged step data and clear it only after success');
assert.ok(
  !queue.includes("for(const [step,stepState] of [['understand',item.step1],['contact',item.step2]])") &&
  queue.includes("const startStep=async step=>") &&
  queue.includes("request({action:'claim',journey_id:selected.id,step})"),
  'opening a visitor must not claim both steps; operators must explicitly claim only the step they are handling'
);
assert.ok(queue.includes("Start Step 1")&&queue.includes("Start Step 2")&&
  queue.includes("const ownsStepClaim=step=>")&&queue.includes("const anotherOperatorHasStep=step=>"),
  'each step must expose its own claim state and independent start action');
assert.ok(queue.includes("Start this step before saving. Your claim applies only to this step.")&&
  queue.includes("!ownsStepClaim('understand')")&&queue.includes("!ownsStepClaim('contact')"),
  'an operator cannot edit, dismiss or save a step unless they hold that exact step claim');
assert.ok(queue.includes("setInterval(renew,45000)")&&
  queue.includes("document.visibilityState!=='visible'")&&
  service.includes("INTERVAL '3 minutes'"),
  'active operators renew claims while viewing the visitor; hidden tabs allow the temporary lease to expire');
assert.ok(service.includes("keyForClaim(journey.id, step)")&&
  service.includes("lockKey(organizationId, journeyId, step)")&&
  service.includes("FIRST_TIMER_STEP_CLAIM_TAKEN_OVER"),
  'Step 1 and Step 2 claims must be isolated by step and support audited takeover');
assert.ok(queue.includes("await load(true)")&&queue.includes("anotherOperatorHasStep(step)"),
  'the client must refresh authoritative claim ownership and prevent accidental simultaneous editing');

assert.ok(service.includes("SELECT e.id,e.person_id,e.occurred_at,e.created_at,e.metadata")&&
  service.includes("created_at: row.created_at"),
  'the shared queue must expose the journey creation timestamp separately from the earlier attendance timestamp');
assert.ok(queue.includes('<style jsx global>')&&
  queue.includes('ftNotificationList{display:grid')&&queue.includes('overflow-y:auto')&&
  queue.includes('-webkit-overflow-scrolling:touch')&&
  queue.includes('ftVisitorCopy strong{overflow:hidden')&&queue.includes('backdrop-filter:blur(16px)')&&
  queue.includes('-webkit-appearance:none'),
  'the canonical first-timer queue must use a bounded touch-scroll viewport, compact cards, explicit high-contrast text and glass surfaces');

assert.ok(queue.includes('function FirstTimerNotificationStack')&&
  queue.includes('items.length>2&&<div className="ftStackLayer ftStackLayer-2"')&&
  queue.includes('ftStackFront')&&queue.includes('ftNotificationList')&&
  queue.includes('overflow-y:auto')&&queue.includes('scroll-snap-type:y proximity')&&
  queue.includes('delta < -26')&&queue.includes('Math.abs(event.deltaY)>6')&&
  queue.includes('View all {items.length}'),
  'the compact queue must use three progressive glass layers and expand by touch swipe, scroll or a visible control into a scrollable visitor list');
assert.ok(queue.includes("pathname:'/person/[id]'")&&
  queue.includes("first_timer:String(item.id)")&&
  queue.includes('detailOnly&&selected')&&
  queue.includes('ftDetailPage')&&
  queue.includes("router.push(safeInternalPath(backTo))"),
  'tapping a notification must navigate to the real Person Journey and render the same two-step workflow inline');
assert.ok(queue.includes("compact?'firstTimerQueue firstTimerQueueCompact':'firstTimerQueue'")&&
  home.includes('FirstTimerAttentionQueue compact')&&
  queue.includes('!detailOnly&&compact&&toastNotification?.item'),
  'ARIA Today keeps the permanent compact inline stack and receives the transient toast, while Team Care reuses the shared stack without a duplicate toast');
assert.ok(attendance.includes("Mark ${fullName} Present below")&&
  attendance.includes("after attendance is confirmed"),
  'adding a visitor must explicitly guide the operator to confirm attendance before ARIA starts first-timer care');

assert.ok(person.includes("import FirstTimerAttentionQueue from'../../components/FirstTimerAttentionQueue'")&&
  person.includes('detailOnly focusJourneyId={r.query.first_timer}')&&
  person.includes("focusPersonId={String(id||'')}"),
  'the real Person Journey screen must host the canonical inline first-timer steps for the selected person');

console.log('[FIRST-TIMER] 50 language cases and end-to-end source contracts passed.');
