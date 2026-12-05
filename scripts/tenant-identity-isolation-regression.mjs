import assert from 'node:assert/strict';
import fs from 'node:fs';
import { filterRowsToOrganization } from '../lib/aria/tenantScope.js';

const currentOrganization = 'org-havilah-test';
const otherOrganization = 'org-another-church-test';

const foreignPerson = {
  id: '22222222-2222-4222-8222-222222222222',
  organization_id: otherOrganization,
  display_name: 'Bro Nicholas',
  phone: '08031234567'
};
const localPerson = {
  id: '11111111-1111-4111-8111-111111111111',
  organization_id: currentOrganization,
  display_name: 'Bro Nicholas',
  phone: '08031234567'
};

// Same name + phone in another organization must never become an identity candidate.
assert.deepEqual(
  filterRowsToOrganization([foreignPerson], currentOrganization),
  [],
  'a foreign-tenant match must not trigger identity review or block saving'
);

// A mixed result must expose only the signed-in organization's row.
assert.deepEqual(
  filterRowsToOrganization([foreignPerson, localPerson], currentOrganization).map(row => row.id),
  [localPerson.id],
  'foreign-tenant candidates must be removed even if a query/adapter returns them'
);

// Do not fail open when tenant context is missing or malformed.
assert.deepEqual(filterRowsToOrganization([foreignPerson, localPerson], ''), []);
assert.deepEqual(filterRowsToOrganization(null, currentOrganization), []);

// Verify the actual canonical mutation engine uses both SQL tenant predicates and
// the filter above, and the main People API does not keep a separate matcher.
const peopleApi = fs.readFileSync(new URL('../pages/api/people.js', import.meta.url), 'utf8');
const mutationEngine = fs.readFileSync(new URL('../lib/aria/peopleMutationEngine.js', import.meta.url), 'utf8');
assert.ok(
  peopleApi.includes("import{identityNameKey,findIdentityCandidates,updatePersonRecord}from'../../lib/aria/peopleMutationEngine';"),
  'People API must import the canonical identity matcher'
);
assert.doesNotMatch(peopleApi, /async function findIdentityCandidates/, 'People API must not retain a duplicate candidate matcher');
assert.match(peopleApi, /findIdentityCandidates\(orgId,incomingNameKey,phone,client\)/);
assert.match(peopleApi, /async function duplicatePhone\(orgId,phone,excludeId=null,db=pool\)/);
assert.match(peopleApi, /SELECT id,organization_id,display_name,phone FROM people/);
assert.match(peopleApi, /return filterRowsToOrganization\(q\.rows,orgId\)\[0\]\|\|null/);
assert.ok(mutationEngine.includes("FROM people p WHERE p.organization_id=$1 AND p.status='active'"),'the active identity candidate query must remain tenant-scoped');
const nonActiveCandidatePredicate = '" AND "+nonActiveCandidateExpr+" "';
const oldArchivedCandidatePredicate = '" AND (NOT "+mergedArchiveExpr+" OR ("+phoneMatchExpr+")) "';
assert.ok(
  mutationEngine.includes(`const nonActiveCandidateExpr="(p.status='inactive' OR ("+mergedArchiveExpr+" AND "+phoneMatchExpr+"))";`),
  'normal archived records are removals and must be excluded; merged archives are eligible only with a phone collision'
);
assert.ok(mutationEngine.includes(nonActiveCandidatePredicate),'the archived/inactive lifecycle predicate must be applied to the canonical query');
assert.ok(!mutationEngine.includes(oldArchivedCandidatePredicate),'the old predicate that admitted every non-merged archived record must stay retired');
assert.ok(mutationEngine.includes(`FROM people p WHERE p.organization_id=$1 AND p.status IN ('inactive','archived')`),'the historical-status scan must apply the non-active eligibility gate below');
assert.match(mutationEngine, /const scopedRows=filterRowsToOrganization\(result\.rows,organizationId\)/);
assert.ok(mutationEngine.includes("organization_id:String(row.organization_id)"), 'Every identity candidate must preserve its source organization ID.');
assert.ok(peopleApi.includes('filterRowsToOrganization(rawCandidates,orgId)'), 'The People API must reject foreign-tenant candidates again at its response boundary.');
assert.ok(peopleApi.includes('discarded_foreign_candidate_count'), 'If a foreign candidate is ever returned, production logs must identify the request without logging contact details.');
assert.ok(mutationEngine.includes('WHERE id=$"+idIndex+"::uuid AND organization_id=$"+organizationIndex'), 'person updates must bind both the target UUID and trusted organization ID');

console.log('Tenant identity isolation regression checks passed.');
