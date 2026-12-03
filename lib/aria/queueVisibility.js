// lib/aria/queueVisibility.js
const RETIRED_FIRST_TIMER_KINDS = new Set([
  'new_person_welcome',
  'first_session_check_in'
]);

export function isRetiredWelcomeProjection(item) {
  const metadata = item?.metadata || item?.action_metadata || {};
  const kind = String(metadata.kind || '').trim().toLowerCase();
  const taskKind = String(item?.task_kind || '').trim().toLowerCase();
  const label = String(item?.label || '').trim().toUpperCase();
  const firstVisitRequired = metadata.first_visit_required === true ||
    String(metadata.first_visit_required || '').trim().toLowerCase() === 'true';

  return RETIRED_FIRST_TIMER_KINDS.has(kind) ||
    firstVisitRequired ||
    taskKind === 'welcome' ||
    label === 'WELCOME' ||
    item?.draft_action_type === 'welcome_and_onboard';
}
