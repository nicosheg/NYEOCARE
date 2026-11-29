// lib/aria/firstTimerInterpreter.js
import crypto from 'node:crypto';
import { generateText } from '../aiGateway';

const clean = (value, max = 1200) => String(value ?? '').replace(/\u0000/g, '').trim().slice(0, max);
const list = value => Array.isArray(value) ? value.map(item => clean(item, 220)).filter(Boolean).slice(0, 8) : [];
const sensitivePattern = /\b(pray(?:er)?|medical|hospital|diagnos(?:is|ed)|medication|abuse|violence|suicid(?:e|al)|debt|financial hardship|marriage problem|domestic|confidential|secret|illness|depress(?:ion|ed)|cancer|hiv|pregnan(?:t|cy)|legal trouble)\b/i;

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

  if (sensitivePattern.test(source)) {
    const prayer = /\b(pray|prayer|praying)\b/i.test(source);
    const support = /\b(help|support|assistance|need)\b/i.test(source);
    return {
      ...base,
      status: 'human_review_required',
      confidence: 1,
      prayer_request: prayer,
      support_request: support,
      uncertainties: ['This note may contain sensitive information and has been kept restricted for an authorised human to review.'],
      evidence: [{ field: prayer ? 'prayer_request' : 'sensitive_context', source: 'operator_note', quote: source.slice(0, 160) }],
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
        return quote && source.toLowerCase().includes(quote.toLowerCase())
          ? { field:clean(item?.field,60), quote } : null;
      }).filter(Boolean).slice(0, 8)
      : [];
    const contradictions = list(parsed.contradictions);
    const confidence = Math.max(0,Math.min(1,Number(parsed.confidence)||0));
    const safe = {
      ...base,
      status: confidence >= 0.85 && contradictions.length === 0 ? 'understood' : 'needs_review',
      confidence,
      personal_context: clean(parsed.personal_context, 420) || null,
      interests: list(parsed.interests),
      prayer_request: parsed.prayer_request === true,
      support_request: parsed.support_request === true,
      unanswered_questions: list(parsed.unanswered_questions),
      uncertainties: list(parsed.uncertainties),
      contradictions,
      evidence,
      sensitive_note_held: false,
      note_sent_to_model: true
    };
    if (evidence.length === 0 && (safe.personal_context || safe.interests.length || safe.prayer_request || safe.support_request)) {
      safe.status = 'needs_review';
      safe.uncertainties = [...safe.uncertainties,'ARIA could not attach a verifiable source quote to its interpretation.'];
    }
    return safe;
  } catch (error) {
    return {
      ...base,
      status: 'interpretation_pending',
      uncertainties: ['ARIA could not interpret this note yet. The original note remains safely stored for authorised review.'],
      note_sent_to_model: false,
      interpreter_error: error?.budgetExceeded ? 'ai_budget_unavailable' : 'provider_unavailable'
    };
  }
}
