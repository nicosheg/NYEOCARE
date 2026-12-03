// lib/aria/queueVisibility.js
const RETIRED_FIRST_TIMER_KINDS = new Set([
  'new_person_welcome',
  'first_session_check_in',
  'care_first_check_in'
]);

const isTrue = value => value === true || String(value ?? '').trim().toLowerCase() === 'true';

export function isRetiredWelcomeProjection(item) {
  if (!item || typeof item !== 'object') return false;

  // Queue projections have existed in several shapes. Inspect all of them instead
  // of letting an empty top-level metadata object hide a legacy action_metadata value.
  const sources = [
    item.metadata,
    item.action_metadata,
    item.payload?.metadata,
    item.payload?.action_metadata
  ].filter(value => value && typeof value === 'object' && !Array.isArray(value));

  const kinds = sources.map(source => String(source.kind || '').trim().toLowerCase());
  const firstSession = sources.some(source => isTrue(source.first_session));
  const firstVisitRequired = sources.some(source => isTrue(source.first_visit_required));
  const taskKinds = [item.task_kind, item.payload?.task_kind]
    .map(value => String(value || '').trim().toLowerCase());
  const labels = [item.label, item.payload?.label]
    .map(value => String(value || '').trim().toUpperCase());
  const draftTypes = [item.draft_action_type, item.payload?.draft_action_type]
    .map(value => String(value || '').trim().toLowerCase());

  return kinds.some(kind => RETIRED_FIRST_TIMER_KINDS.has(kind)) ||
    firstSession ||
    firstVisitRequired ||
    taskKinds.includes('welcome') ||
    labels.includes('WELCOME') ||
    draftTypes.includes('welcome_and_onboard');
}

export function sanitizeHomeBootstrap(value) {
  if (!value || typeof value !== 'object') return value;

  const filterItems = items => Array.isArray(items)
    ? items.filter(item => !isRetiredWelcomeProjection(item))
    : items;

  const rawQueueItems = Array.isArray(value.queue?.items) ? value.queue.items : [];
  const queueItems = filterItems(rawQueueItems);
  const removedQueueItems = rawQueueItems.length - queueItems.length;
  const rawBriefingItems = Array.isArray(value.briefing?.items) ? value.briefing.items : [];
  const briefingItems = filterItems(rawBriefingItems);
  const categories = value.categories && typeof value.categories === 'object'
    ? Object.fromEntries(Object.entries(value.categories).map(([key, items]) => [key, filterItems(items)]))
    : value.categories;

  return {
    ...value,
    queue: value.queue ? {
      ...value.queue,
      ...(Array.isArray(value.queue.items) ? { items: queueItems } : {}),
      ...(removedQueueItems ? {
        todayCount: Math.max(0, (Number(value.queue.todayCount) || rawQueueItems.length) - removedQueueItems)
      } : {})
    } : value.queue,
    briefing: value.briefing
      ? { ...value.briefing, ...(Array.isArray(value.briefing.items) ? { items: briefingItems } : {}) }
      : value.briefing,
    categories
  };
}
