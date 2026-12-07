import fs from 'node:fs';
import assert from 'node:assert/strict';

const read = path => fs.readFileSync(path, 'utf8');
const api = read('pages/api/people.js');
const page = read('pages/people.js');
const mutation = read('lib/aria/peopleMutationEngine.js');
const access = read('lib/attendance/access.js');
const profileApi = read('pages/api/profile.js');
const profileUi = read('pages/profile.js');
const community = read('components/CommunityTab.js');
const attendanceApi = read('pages/api/attendance/add-visitor.js');
const attendanceUi = read('components/AttendanceModal.js');
const capabilityRegistry = read('lib/aria/capabilityRegistry.js');
const validation = read('lib/scanValidation.js');
const decisionPanel = read('components/PeopleEditIdentityDecision.js');
const reviewTab = read('components/ReviewCenterTab.js');

assert.ok(api.includes('normalizeDisplayName(rawName)') && api.includes('identityNameKey(display_name||rawName)'), 'Person creation must normalize names and strip honorifics before identity comparison.');
assert.ok(validation.includes("replace(/^\\s*\\d+[\\.\\)]\\s*/,'')"), 'Leading printed row numbers should be stripped from identity comparison.');
assert.ok(validation.includes("replace(/[^a-z0-9\\s'\\-]/g,' ')"), 'Meaningful digits within a saved person name must remain part of its canonical identity key.');
assert.ok(api.includes('DUPLICATE_IDENTITY_NOT_DISTINCT') && api.includes('PERSON_IDENTITY_REVIEW_REQUIRED') && api.includes('PERSON_IDENTITY_REVIEW_STALE'), 'Creation must prevent identical name+phone identities and route ambiguous matches through a stale-safe review gate.');
assert.ok(api.includes('identity_pair_decisions') && api.includes('identity_shared_contacts') && api.includes("'not_duplicate'"), 'A human review must save an auditable distinct-person decision and verified shared-contact relationships.');
assert.ok(api.includes('const personEditorRoles=[\'owner\',\'admin\',\'leader\',\'worker\',\'user\']'), 'People access must be role-based on application operators, not People type.');
assert.ok(api.includes('fields,identityReview})') && api.includes('candidates:scopedCandidates.map(candidate=>({...candidate,organization_id:orgId,organization_name:req.org.name||null}))'), 'The API must pass edit review decisions and return only tenant-scoped candidates to the UI.');
assert.ok(mutation.includes('identityReview=null') && mutation.includes('PERSON_IDENTITY_REVIEW_REQUIRED') && mutation.includes('recordIdentityReview'), 'Canonical person edits must use the same identity review and audit contract as creation.');
const editIdentityPolicy = read('lib/aria/identityEditPolicy.js');
assert.ok(mutation.includes('let userPrimaryPhoneChanged=false') && mutation.includes('candidatesRequiringEditIdentityReview(identityCandidates,{nameChanged:nameFieldsChanged,phoneChanged:userPrimaryPhoneChanged})'), 'Existing-person edits must distinguish name-only changes from a user-requested phone change; storage-only repair must remain separate.');
assert.ok(editIdentityPolicy.includes('if (phoneChanged)') && editIdentityPolicy.includes('candidate?.phone_match === true') && editIdentityPolicy.includes('candidate?.name_match === true'), 'Phone-only updates review actual phone collisions; name-only and combined edits retain same/similar-name checks.');
const exactGuardIndex = mutation.indexOf('const exactIdentity=identityCandidates.find(candidate=>candidate.name_match&&candidate.phone_match)');
const reviewGuardIndex = mutation.indexOf('if(identityCandidates.length&&review?.confirmed!==true)', exactGuardIndex);
assert.ok(exactGuardIndex >= 0 && reviewGuardIndex > exactGuardIndex, 'Relevant candidates must be filtered before the duplicate and human-review guards.');
assert.ok(mutation.includes("p.status IN ('inactive','archived')"), 'Possible identity matches must include archived records so a former person cannot be re-created as a duplicate.');
assert.ok(page.includes('I verified these are separate people') && page.includes('Open Review Center') && page.includes('DUPLICATE_IDENTITY_NOT_DISTINCT') && page.includes('Open record'), 'The People screen must expose human review and block a second record for an identical name+phone pair.');
assert.ok(
 page.includes('{editIdentityReview&&<PeopleEditIdentityDecision') &&
 decisionPanel.includes('Merge records') &&
 decisionPanel.includes('Keep separate') &&
 decisionPanel.includes('Open full review') &&
 decisionPanel.includes("fetch('/api/review/person-identity-action'") &&
 decisionPanel.includes("data?.review_status !== 'resolved'") &&
 !decisionPanel.includes("router.push('/person/"),
 'A queued People edit must offer merge, keep-separate and full Review Center paths, reuse the verified identity action API, and never navigate to a candidate Journey.'
);
assert.ok(
 page.includes("Boolean(editIdentityReview?.review_id)") && page.includes("'Review pending'") &&
 decisionPanel.includes('IDENTITY_EDIT_TARGET_STALE') && decisionPanel.includes('remains pending') && decisionPanel.includes('latest changes you just tried were') && decisionPanel.includes('Open existing review'),
 'Once a review exists, the stale editor must not create competing drafts and failed/stale decisions must stay pending.'
);
assert.ok(
 mutation.includes("source:'people_edit_identity_review'") &&
 mutation.includes('request_context:') &&
 mutation.includes("review_id:String(durable.id)") &&
 mutation.includes("await client.query('COMMIT')") &&
 api.includes("review_id:String(err.review_id)"),
 'A conflicting People edit must persist its proposal and source-person reference before exposing the durable review ID to the client.'
);
assert.ok(mutation.includes("if(existingName.honorific&&!incomingName.honorific)incoming=existingName.honorific+' '+incoming"), 'A direct numeric-name edit must preserve existing honorifics while retaining the edited name text.');
assert.ok(mutation.includes("replace(/[^a-z0-9]+/g,' ').trim()"), 'Identity comparison for direct edits must preserve digits within names.');
assert.ok(access.includes("'owner', 'admin', 'leader', 'worker', 'user'"), 'Legacy user accounts must remain usable as operators until role migration is designed.');
assert.ok(profileApi.includes('auth.admin.updateUserById') && profileApi.includes('user_metadata:{...authMetadata,name:canonicalName,full_name:canonicalName}'), 'The canonical NYEOCARE profile name must synchronize to Supabase Auth metadata.');
assert.ok(profileUi.includes('d.identity_sync_warning||\'Saved\''), 'A failed metadata sync must not be falsely reported as a clean save.');
assert.ok(community.includes('Array.isArray(data.items)'), 'Legacy People views must understand the paginated People API response.');
assert.ok(community.includes('full_name: editName.trim()') && community.includes('PERSON_IDENTITY_REVIEW_REQUIRED'), 'Legacy People edit/create controls must use the canonical full_name contract and offer the same human identity review.');
assert.ok(attendanceApi.includes('findIdentityCandidates') && attendanceApi.includes('recordIdentityReview') && attendanceApi.includes('PERSON_IDENTITY_REVIEW_REQUIRED'), 'Adding a visitor during attendance must review same-phone and similar-name candidates and persist verified shared-contact evidence.');
assert.ok(attendanceUi.includes('visitorIdentityReview') && attendanceUi.includes('I verified this is a separate person') && attendanceUi.includes('Open Review Center') && attendanceUi.includes('PERSON_IDENTITY_REVIEW_IN_PROGRESS'), 'Attendance must preserve identity review, prevent stale overrides, and keep the durable Review Center reachable.');
const bulkApi = read('pages/api/people/bulk-create.js');
assert.ok(bulkApi.includes("item.outcome.status='needs_review'") && bulkApi.includes('findIdentityCandidates') && bulkApi.includes('recordIdentityReview'), 'Bulk add must review possible identity matches and persist verified distinct-person decisions.');
assert.ok(bulkApi.includes("return `($${first},$1,$${first + 1}") && bulkApi.includes('row.person_id'), 'Bulk insert must bind every pre-generated person UUID and value with valid PostgreSQL placeholders.');
assert.ok(mutation.includes('Possible identity matches need human review before ARIA can create this person.') && mutation.includes("source:'aria_person_create_identity_review'"), 'ARIA direct person creation must use the same human identity-review contract.');
assert.ok(mutation.includes('The proposed row is in Review Center; no new person was saved for this row.') && mutation.includes('identityNameKey(parsedName.display_name||row.name)'), 'ARIA roster import must leave ambiguous rows unsaved and direct them to the durable Review Center.');
assert.ok(read('lib/aria/capabilityEngine.js').includes('identityReview:parameters.identity_review||null') && read('lib/aria/capabilityEngine.js').includes('requireActor(organizationId,actorId)'), 'ARIA person creation must use operator authorization and pass reviewed identity decisions.');
for (const name of ['create_person','import_people_roster','update_person_record']) {
  const start = capabilityRegistry.indexOf(name + ':{');
  const end = capabilityRegistry.indexOf('\n', start);
  const definition = capabilityRegistry.slice(start, end < 0 ? capabilityRegistry.length : end);
  assert.ok(start >= 0 && !definition.includes("requiredRole:'owner_or_admin'") && !/Owner\/admin only/.test(definition), name + ' must not retain owner/admin-only registry metadata that blocks the user role before server authorization.');
}
assert.ok(read('lib/aria/commandEngine.js').includes('PERSON_IDENTITY_REVIEW_REQUIRED') && read('lib/aria/commandEngine.js').includes('Open People and use Add one person'), 'ARIA must explain identity conflicts and direct operators to the human-review workflow.');
assert.ok(read('pages/person/[id].js').includes('editIdentityReview') && read('pages/person/[id].js').includes('PERSON_IDENTITY_REVIEW_REQUIRED'), 'The person profile editor must also offer human identity review rather than fail closed with a generic error.');
assert.ok(read('pages/person/[id].js').includes('{editIdentityReview&&<PeopleEditIdentityDecision') && decisionPanel.includes('data-person-journey-identity-review') && decisionPanel.includes('Only people in this organization are included.'), 'Person Journey must use the same organization-scoped decision panel as the People card editor.');
assert.ok(api.includes('discarded_foreign_candidate_count') && api.includes('request_id:req.nyeoRequestId||null'), 'Identity conflicts must be traceable without logging or exposing contact PII.');
const identityReviewApi = read('pages/api/review/index.js');
const identityReviewAction = read('pages/api/review/person-identity-action.js');
const identityReviewQueue = read('lib/personIdentityReviewQueue.js');
const bulkCreateApi = read('pages/api/people/bulk-create.js');
const attendanceVisitorApi = read('pages/api/attendance/add-visitor.js');
const manualIdentityGate = read('pages/api/people.js');
const duplicateDetector = read('lib/duplicateDetector.js');
assert.ok(manualIdentityGate.includes('persistPersonIdentityReview') && manualIdentityGate.includes('PERSON_IDENTITY_REVIEW_IN_PROGRESS'), 'A blocked manual create must persist its draft and candidate IDs durably before returning a conflict.');
assert.ok(identityReviewApi.includes('person_identity_review_items') && identityReviewApi.includes("kind:'person_identity_review'") && identityReviewApi.includes('identityItems.length'), 'Review Center must include every pending manual-create identity review in its normal queue.');
assert.ok(identityReviewAction.includes("action==='merge'") && identityReviewAction.includes("action==='edit'") && identityReviewAction.includes("action==='keep_separate'") && identityReviewAction.includes("status='resolved'"), 'Durable identity reviews must support merge, keep-separate, edit-pending, and explicit resolution.');
assert.ok(identityReviewAction.includes('upsertCreateRequest') && identityReviewAction.includes('IDENTITY_REVIEW_RESOLUTION_VERIFICATION_FAILED'), 'Review actions must be idempotent and verify the durable decision before closing.');
assert.ok(identityReviewQueue.includes('person_identity_review_items') && identityReviewQueue.includes("status='pending'") && identityReviewQueue.includes('PERSON_IDENTITY_REVIEW_IN_PROGRESS'), 'Queue persistence must preserve pending work and refuse to overwrite a review edited elsewhere.');
assert.ok(bulkCreateApi.includes('persistPersonIdentityReview') && attendanceVisitorApi.includes('persistPersonIdentityReview') && mutation.includes('persistPersonIdentityReview'), 'Bulk add, attendance visitor creation, and ARIA direct creation must use durable review persistence too.');
assert.ok(duplicateDetector.includes("['keep_separate','not_duplicate'].includes(x.decision)"), 'Human-confirmed not-duplicate decisions must stop repeat duplicate suggestions.');
const reviewMerge=read('pages/api/review/person-identity-action.js');
assert.ok(reviewTab.includes(`e?.code==='PERSON_IDENTITY_REVIEW_STALE'&&active?.kind==='person_identity_review'`) &&
  reviewTab.includes('const refreshedCandidates=Array.isArray(e.data?.candidates)?e.data.candidates:[]') &&
  reviewTab.includes('candidates:refreshedCandidates') &&
  reviewTab.includes('setSelected(null)') &&
  reviewTab.includes('await load({silent:true})'),
  'a stale identity review must refresh its live candidate set in the open detail view without resolving or dismissing the pending proposal');
assert.ok(identityReviewApi.includes("identity_state:readyToAdd?'ready_to_add'") &&
  identityReviewApi.includes('historical_review_reasons:readyToAdd?historicalReasons:[]') &&
  identityReviewApi.includes('review_reasons:currentReasons'),
  'a pending proposal with no current candidate must be represented as ready to add, while historical match evidence is kept separate from current reasons.');
assert.ok(reviewTab.includes("title:'New additions'") &&
  reviewTab.includes('filter:x=>isReadyAdditionItem(x)') &&
  reviewTab.includes("identity_state!=='ready_to_add'") &&
  reviewTab.includes('Original trigger · historical only') &&
  reviewTab.includes('Ready to add · no current duplicate') &&
  reviewTab.includes('Add new person'),
  'a no-match person proposal must leave the Duplicates group, show its old trigger as historical, and offer a clear explicit Add action.');
assert.ok(reviewMerge.includes("identityState==='ready_to_add'") &&
  reviewMerge.includes('identity_state:identityState') &&
  reviewMerge.includes('historical_review_reasons:identityState==='),
  'the server must return the same ready-to-add classification when candidates change during an open review.');
assert.ok(reviewTab.includes("result?.review_status!=='resolved'") &&
  reviewTab.includes('if(result?.verified!==true||result?.persisted!==true||result?.review_status!==\'resolved\'||!result?.person_id)'),
  'a refreshed stale review must never be removed from the queue until an explicit server-verified decision resolves it');
assert.ok(mutation.includes('durable.status!==\'pending\'') && mutation.includes('randomUUID()'), 'A resolved edit review must not be reused as a new pending review when the same proposal is submitted again.');
assert.ok(mutation.includes('updated_at:current.updated_at?new Date(current.updated_at).toISOString():null'), 'A People edit identity review must capture the source record version when it is queued.');
assert.ok(reviewMerge.includes('IDENTITY_EDIT_TARGET_STALE') && reviewMerge.includes('The original person changed after this review was created.'), 'A stale edit review must refresh and remain pending rather than overwrite a newer source record.');
assert.ok(identityReviewApi.includes("String(liveRow.status||'').toLowerCase()==='archived'") && identityReviewApi.includes('original_review_reasons'), 'The Review Center queue must hide archived or missing candidates while retaining the original evidence that triggered the pending review.');
assert.ok(identityReviewAction.includes("action==='refresh'") && identityReviewAction.includes('sameCandidateSnapshot') && identityReviewAction.includes('original_matches') && identityReviewAction.includes('last_revalidated_at'), 'Opening a pending identity review must revalidate and persist its live candidate snapshot without erasing original evidence.');
assert.ok(reviewTab.includes("action:'refresh'") && reviewTab.includes('identityRefreshStatus') && reviewTab.includes('Retry current-match check') && reviewTab.includes('Ready to add · no current duplicate') && reviewTab.includes("status||'').toLowerCase()!=='archived'"), 'Review Center must hide archived candidates immediately, revalidate on open, and block decisions until current candidates are verified.');
console.log('[PERSON IDENTITY REVIEW REGRESSION]');
console.log('PASS: honorific normalization, strict identity uniqueness, human review, shared contact evidence, edit review, account access, and profile-name synchronization.');
