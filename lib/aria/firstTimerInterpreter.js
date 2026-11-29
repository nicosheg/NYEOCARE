// lib/aria/firstTimerInterpreter.js
import crypto from 'node:crypto';
import { generateText } from '../aiGateway';

const clean = (value, max = 1200) => String(value ?? '').replace(/\u0000/g, '').trim().slice(0, max);
const list = value => Array.isArray(value) ? value.map(item => clean(item, 220)).filter(Boolean).slice(0, 8) : [];
const sensitivePattern = /\b(pray(?:er)?|medical|hospital|diagnos(?:is|ed)|medication|abuse|abused|assault|rape|violence|suicid(?:e|al)|debt|financial hardship|money problem|marriage problem|domestic|confidential|secret|illness|depress(?:ion|ed)|cancer|hiv|pregnan(?:t|cy)|legal trouble|divorce|bereave(?:ment|d)|grieving|eviction|homelessness)\b/i;
const emailPattern = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
const phonePattern = /(?:\+?234|0)[\s().-]?(?:70|71|80|81|90|91)\d(?:[\s().-]?\d){7}\b/i;

export function getFirstTimerSensitiveSummary(value) {
  const source=clean(value,1200);
  const prayerPositive=/\b(?:please\s+pray|kindly\s+pray|pray(?:ing)?\s+for\s+(?:me|us|him|her|them|my|our)|remember\s+(?:me|us|him|her|them)\s+in\s+(?:your\s+)?prayers?|(?:i|we|he|she|they)\s+(?:need|needs|would\s+appreciate)\s+(?:some\s+)?prayer|prayer\s+request|asking\s+for\s+prayer)\b/i.test(source);
  const prayerNegative=/\b(?:no|not|don't|do\s+not|doesn't|does\s+not|didn't|did\s+not|never|without)\s+(?:(?:need|want|require|have)\s+)?(?:any\s+)?(?:need\s+for\s+)?(?:a\s+)?(?:prayer|prayers|prayer\s+request)\b|\bnot\s+asking\s+for\s+prayer\b|\bno\s+prayer\s+request\b/i.test(source);
  const supportPositive=/\b(?:please\s+)?(?:help|support|assist)\s+(?:me|us|him|her|them)\b|\b(?:i|we|he|she|they)\s+(?:need|needs|would\s+appreciate|could\s+use|are\s+asking\s+for)\s+(?:some\s+)?(?:help|support|assistance)\b|\b(?:requesting|asked\s+for|asking\s+for)\s+(?:some\s+)?(?:help|support|assistance)\b/i.test(source);
  const supportNegative=/\b(?:no|not|don't|do\s+not|doesn't|does\s+not|didn't|did\s+not|never|without)\s+(?:(?:need|want|require|have)\s+)?(?:any\s+)?(?:need\s+for\s+)?(?:help|support|assistance)\b|\b(?:no|not)\s+(?:help|support|assistance)\s+(?:is\s+)?needed\b|\bnot\s+asking\s+for\s+(?:help|support|assistance)\b/i.test(source);
  const directPersonalData=emailPattern.test(source)||phonePattern.test(source);
  return {
    restricted:sensitivePattern.test(source)||directPersonalData,
    prayer_request:prayerPositive&&!prayerNegative,
    support_request:supportPositive&&!supportNegative,
    direct_personal_data:directPersonalData
  };
}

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
  if (sensitivePattern.test(source)||sensitiveSummary.direct_personal_data) {
    const field=sensitiveSummary.prayer_request?'prayer_request':sensitiveSummary.support_request?'support_request':sensitiveSummary.direct_personal_data?'direct_personal_data':'sensitive_context';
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
