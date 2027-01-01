// scripts/attendance-absentee-contacts-regression.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isOrganizationAdmin } from '../lib/attendance/access.js';
import { normalizePhoneList } from '../lib/phoneUtils.js';

const read=path=>fs.readFileSync(new URL('../'+path,import.meta.url),'utf8');
const route=read('pages/api/attendance/absentee-contacts.js');
const historyApi=read('pages/api/attendance/history.js');
const panel=read('components/AttendanceHistoryPanel.js');
const apiHelpers=read('lib/apiHelpers.js');

assert.equal(isOrganizationAdmin('owner'),true);
assert.equal(isOrganizationAdmin('admin'),true);
for(const role of ['leader','worker','user','member','visitor','',null,undefined])assert.equal(isOrganizationAdmin(role),false);

assert.ok(route.includes("import { withAdmin } from '../../../lib/apiHelpers';"),'contact export must use the server-side admin guard');
assert.ok(apiHelpers.includes("if(!['owner','admin'].includes(req.user.role))"),'withAdmin must reject non-admin organization roles');
assert.ok(route.includes("req.method!=='POST'")&&route.includes("res.setHeader('Allow','POST')"),'contact details must not be exposed through a read-only GET route');
assert.ok(route.includes("ar.present=false"),'the phone list must include only explicitly recorded absent rows');
assert.ok(route.includes('ar.organization_id=$1')&&route.includes('p.organization_id=ar.organization_id')&&route.includes('ar.session_id=$2'),'the contact query must remain organization- and session-scoped');
assert.ok(route.includes("GROUPS=Object.freeze({men:'Men',women:'Women',youth:'Youth'})"),'only the three supported leader groups may be exported');
assert.ok(route.includes('normalizePhoneList(row,{limit:4})'),'phone values must be normalized and bounded');
assert.ok(route.includes('req.user?.name')&&route.includes('admin_name:adminName'),'the admin name must come from the server-resolved account, not request input');
assert.ok(route.includes('INSERT INTO aria_activity_log')&&route.includes('absentee_contact_list_prepared'),'preparing a contact list must create an audit event');
assert.ok(route.includes('req.user.id,req.user.role,sessionId'),'the audit event must retain the authenticated actor and session');
assert.ok(route.includes('contacts_with_phone:withPhone')&&route.includes('contacts_without_phone:contacts.length-withPhone'),'the audit event must record counts without phone values');
assert.ok(!/phone_numbers:\s*contacts|metadata:.*phone_numbers/s.test(route),'the audit metadata must not store contact numbers');

assert.ok(historyApi.includes('isOrganizationAdmin(req.user?.role)')&&historyApi.includes('can_share_absentee_contacts'),'the UI capability flag must come from the server role');
assert.ok(panel.includes("detail?.can_share_absentee_contacts!==true"),'the client must refuse to prepare numbers when the server capability flag is absent');
assert.ok(panel.includes("request('/api/attendance/absentee-contacts'")&&panel.includes("method:'POST'"),'the phone list must be requested through the protected API');
assert.ok(panel.includes("'Shared by: '+prepared.admin_name"),'the outbound contact message must identify the admin by name');
assert.ok(panel.includes('navigator.share({title:')&&panel.includes('navigator.clipboard.writeText(message)'),'contact lists must support native sharing and clipboard fallback');
assert.ok(panel.includes('Admin contact sharing')&&panel.includes('Owners and admins only'),'the UI must clearly distinguish privileged contact sharing');

const phones=normalizePhoneList({
  phone:'08012345678',
  phone_numbers:[
    {raw:'08012345678',normalized:'+2348012345678',index:1},
    {raw:'08123456789',normalized:'+2348123456789',index:2},
    {raw:'not-a-number',index:3}
  ]
});
assert.deepEqual(phones,['+2348012345678','+2348123456789'],'the export must deduplicate and normalize Nigerian phone values');

console.log('[ATTENDANCE ABSENTEE CONTACTS REGRESSION]');
console.log('PASS: admin-only server gate, explicit-absence and tenant scoping, trusted admin attribution, audit logging, UI gating, and phone normalization.');
