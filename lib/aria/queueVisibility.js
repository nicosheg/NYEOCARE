// lib/aria/queueVisibility.js
const RETIRED_FIRST_TIMER_KINDS = new Set([
  'new_person_welcome',
  'first_session_check_in'
]);

export function isRetiredWelcomeProjection(item) {
  const kind = item?.metadata?.kind || item?.action_metadata?.kind || '';
  return RETIRED_FIRST_TIMER_KINDS.has(String(kind));
}
