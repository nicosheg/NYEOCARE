// lib/aria/firstTimerInterpreter.js
import crypto from 'node:crypto';
import { generateText } from '../aiGateway';
import { getFirstTimerSensitiveSummary } from './firstTimerEvidence';

const clean = (value, max = 1200) => String(value ?? '').replace(/\u0000/g, '').trim().slice(0, max);
const list = value => Array.isArray(value) ? value.map(item => clean(item, 220)).filter(Boolean).slice(0, 8) : [];

function parseJson(value) {
  const raw = String(value || '').trim().replace(/^\uFEFF/, '');
  try { return JSON.parse(raw); } catch {}
  const match = raw.match(/\{[\s\S]*\}/);
  if (match) { try { return JSON.parse(match[0]); } catch {} }
  return null;
}

function escapeRegex(value) {
  return String(value).replace(/[|\\{}()[\]^$+*?.]/g, '\\$&');
}

export async function interpretFirstTimerNote({ organizationId, note, visitIntention, personName }) {
  const source = clean(note, 1200);
  const base = {
    status: 'needs_review',
    confidence: 0,
    visit_intention: visitIntention || 'unknown',
    personal_context: null,
    interests: [],
    prayer_request: false,
    support_request: false,
    unanswered_questions: [],
    uncertainties: [],
    contradictions: [],
    evidence: [],
    sensitive_note_held: false,
    note_sent_to_model: false
  };
  if (!source) return { ...base, status:'understood', confidence:1 };

  const sensitiveSummary=getFirstTimerSensitiveSummary(source);
  if (sensitiveSummary.support_conflict) {
    return {
      ...base,
      status:'needs_review',
      confidence:0,
      contradictions:['The note both requests and declines support. An authorised operator must clarify before ARIA suggests a next step.'],
      uncertainties:['The support preference is contradictory and was not sent to the language model.'],
      evidence:[{field:'support_request',source:'operator_note',quote:source.slice(0,160)}],
      note_sent_to_model:false
    };
  }

  if (sensitiveSummary.restricted) {
    const field=sensitiveSummary.prayer_sensitive?'prayer_request':sensitiveSummary.support_request?'support_request':sensitiveSummary.direct_personal_data?'direct_personal_data':'sensitive_context';
    return {
      ...base,
      status: 'human_review_required',
      confidence: 1,
      prayer_request: sensitiveSummary.prayer_request,
      support_request: sensitiveSummary.support_request,
      uncertainties: ['This note contains sensitive or directly identifying information and has been kept restricted for an authorised human to review.'],
      evidence: [{ field, source: 'operator_note', quote: source.slice(0, 160) }],
      sensitive_note_held: true,
      note_sent_to_model: false
    };
  }

  const anonymized = personName
    ? source.replace(new RegExp(escapeRegex(personName), 'ig'), '[VISITOR]')
    : source;
  const system = [
    'You are the evidence interpreter for NYEOCARE first-timer welcome interactions.',
    'Return one valid JSON object only. Do not use markdown or text outside JSON.',
    'Interpret only information explicitly present in the note. Understand Nigerian English, informal expressions, spelling mistakes, short fragments, incomplete sentences, mixed statements and voice-to-text errors. Do not penalize grammar or dialect. Do not infer contact permission, membership intent, willingness to join, family details, religion, health status, or a care responsibility.',
    'The operator selection is a reported answer, not proof beyond that. Compare the note with it and report contradictions. Never silently replace the selection.',
    'Evidence quotes must be exact short substrings from the note. When uncertain, use an empty value and explain the uncertainty.',
    'Schema: {"confidence":0.0,"personal_context":null,"interests":[],"prayer_request":false,"support_request":false,"unanswered_questions":[],"uncertainties":[],"contradictions":[],"evidence":[{"field":"string","quote":"exact source substring"}]}.',
    'Selected visit intention: ' + String(visitIntention || 'unknown') + '.',
    'Contact preference is collected separately. Never infer it from this note.'
  ].join('\n');
  try {
    const response = await generateText({
      organizationId,
      purpose: 'aria',
      system,
      user: anonymized,
      maxTokens: 420,
      temperature: 0,
      json: true,
      idempotencyKey: 'first-timer-interpretation:' + crypto.createHash('sha256').update(source).digest('hex')
    });
    const parsed = parseJson(response?.text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ...base, uncertainties:['ARIA could not verify a structured interpretation. Human review is required.'], note_sent_to_model:true };
    }
    const evidence = Array.isArray(parsed.evidence)
      ? parsed.evidence.map(item => {
        const quote = clean(item?.quote, 180);
        return quote && source.includes(quote)
          ? { field:clean(item?.field,60), quote } : null;
      }).filter(Boolean).slice(0, 8)
      : [];
    const hasEvidence = (...fields) => evidence.some(item =>
      fields.some(field => item.field.toLowerCase() === field)
    );
    const rawPersonalContext=clean(parsed.personal_context,420)||null;
    const rawInterests=list(parsed.interests);
    const rawPrayerRequest=parsed.prayer_request===true;
    const rawSupportRequest=parsed.support_request===true;
    const rawQuestions=list(parsed.unanswered_questions);
    const personalContext=hasEvidence('personal_context','context')?rawPersonalContext:null;
    const interests=hasEvidence('interests','interest')?rawInterests:[];
    const prayerRequest=rawPrayerRequest&&hasEvidence('prayer_request','prayer');
    const supportRequest=rawSupportRequest&&hasEvidence('support_request','support')&&sensitiveSummary.support_request;
    const unansweredQuestions=hasEvidence('unanswered_questions','question')?rawQuestions:[];
    const evidenceMissing=Boolean(
      (rawPersonalContext&&!personalContext)||
      (rawInterests.length&&!interests.length)||
      (rawPrayerRequest&&!prayerRequest)||
      (rawSupportRequest&&!supportRequest)||
      (rawQuestions.length&&!unansweredQuestions.length)
    );
    const contradictions = list(parsed.contradictions);
    const confidence = Math.max(0,Math.min(1,Number(parsed.confidence)||0));
    const uncertainties=list(parsed.uncertainties);
    if(evidenceMissing)uncertainties.push('One or more suggested insights did not include an exact source quote and were withheld.');
    const safe = {
      ...base,
      status: confidence >= 0.85 && contradictions.length === 0 && uncertainties.length === 0 ? 'understood' : 'needs_review',
      confidence,
      personal_context: personalContext,
      interests,
      prayer_request: prayerRequest,
      support_request: supportRequest,
      unanswered_questions: unansweredQuestions,
      uncertainties,
      contradictions,
      evidence,
      sensitive_note_held: false,
      note_sent_to_model: true
    };
    if (evidence.length === 0 && (safe.personal_context || safe.interests.length || safe.prayer_request || safe.support_request || safe.unanswered_questions.length)) {
      safe.status = 'needs_review';
      safe.uncertainties = [...safe.uncertainties,'ARIA could not attach a verifiable source quote to its interpretation.'];
    }
    return safe;
  } catch (error) {
    return {
      ...base,
      status: 'interpretation_pending',
      uncertainties: ['ARIA could not interpret this note yet. The original note remains safely stored for authorised review.'],
      note_sent_to_model: null,
      note_submission_status: 'attempted_delivery_unknown',
      interpreter_error: error?.budgetExceeded ? 'ai_budget_unavailable' : 'provider_unavailable'
    };
  }
}
