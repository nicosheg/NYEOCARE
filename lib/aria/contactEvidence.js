// lib/aria/contactEvidence.js

const NEUTRAL = [
  /\b(?:don't|do not) mind if (?:you|someone|the church|the team)\s+(?:do not|don't|does not|doesn't)\s+(?:call|contact|reach out|message|text|follow[- ]?up)\b/i,
  /\b(?:it|that)\s+(?:doesn't|does not) matter (?:if|whether) (?:you|someone)\s+(?:call|contact|reach out|message|text)\b/i,
  /\bmaybe later\b.*\b(?:call|contact|follow[- ]?up|reach out|message|text|whatsapp)\b|\bnot sure (?:yet )?(?:about (?:contact|follow[- ]?up)|if (?:we|you|the church|the team|someone) (?:should|can|may) (?:call|contact|reach out|message|text))\b/i
];

const NOT_ASKED = [
  /\b(?:we|i|they|he|she|the team|the operator)\s+(?:haven't|have not|hasn't|has not|didn't|did not)\s+(?:asked|discussed|checked|spoken)\s+(?:(?:them|him|her|the visitor|the person)\s+)?(?:about\s+)?(?:contact|follow[- ]?up|reaching out|calling|messaging|phone|texting|whatsapp)\b/i,
  /\b(?:we|i|they|he|she|the team|the operator)\s+(?:haven't|have not|hasn't|has not|didn't|did not)\s+asked\s+(?:them|him|her|the visitor|the person)\s+(?:if|whether)\s+(?:they|he|she|the visitor|the person)\s+(?:are|is|would be)\s+okay\s+with\s+(?:a\s+)?(?:call|contact|follow[- ]?up|message|text)\b/i,
  /\bnot asked yet\b.*\b(?:contact|follow[- ]?up|call|message|text)\b|\bnot discussed yet\b.*\b(?:contact|follow[- ]?up|call|message|text)\b/i

];

const DECLINED = [
  /\b(?:please\s+)?(?:don't|do not|never)\s+(?:call|contact|reach out|message|text|whatsapp|follow[- ]?up|check in|check on)\b/i,
  /\b(?:no calls?|no messages?|no follow[- ]?up|do not contact|don't contact|not interested in being contacted|please leave me alone)\b/i,
  /\b(?:he|she|they|i|we|the visitor|visitor)\s+(?:said|says|told us|asked|mentioned)\s+(?:that\s+)?(?:he|she|they|i|we)?\s*(?:doesn't|does not|don't|do not|wouldn't|would not)\s+want\s+(?:anyone|anybody)?\s*(?:to\s+)?(?:call|contact|reach out|message|text|follow[- ]?up|calling|contacting|messaging|texting)\b/i,
  /\b(?:doesn't|does not|don't|do not|wouldn't|would not)\s+want\s+(?:anyone|anybody)?\s*(?:to\s+)?(?:call|contact|reach out|message|text|follow[- ]?up|calling|contacting|messaging|texting|checking in)\b/i,
  /\b(?:i|we|he|she|they)\s+(?:am|are|is)\s+not\s+comfortable\s+being\s+(?:contacted|called|messaged|texted)\b/i,
  /\b(?:no need|no reason)\s+to\s+(?:call|contact|reach out|message|text|follow[- ]?up)\b/i,
  /\b(?:asked|requested|told us)\s+(?:us\s+)?not\s+to\s+(?:call|contact|reach out|message|text|follow[- ]?up)\b/i,
  /\b(?:won't|wouldn't) appreciate (?:any )?(?:calls?|messages?|texts?|follow[- ]?ups?)\b/i,
  /\b(?:i(?:'d| would)\s+)?(?:rather not|prefer not to)\s+(?:receive|get|have|be)\s+(?:a\s+)?(?:calls?|contact(?:ed)?|messages?|texts?|follow[- ]?ups?)(?:\s+(?:calls?|messages?|texts?))?\b/i,
  /\b(?:i|we|he|she|they)?\s*(?:don't|do not|doesn't|does not|wouldn't|would not)\s+want\s+(?:a |any )?(?:follow[- ]?up|calls?|messages?|texts?|contact|to be contacted)\b/i,
  /\b(?:i(?:'d| would)\s+)?(?:rather not|prefer not to)\s+(?:receive|get|have)\s+(?:a\s+)?(?:call|contact|message|text|follow[- ]?up)(?:s|\s+(?:calls?|messages?|texts?))?\b/i
];

const AGREED = [
  /\b(?:please|you can|feel free to|happy for you to)\s+(?:call|contact|reach out|message|text|whatsapp|check in|follow[- ]?up)\b/i,
  /\b(?:i|we|he|she|they)(?:'d| would| will)\s+appreciate\s+(?:(?:someone|you|the team|the pastor)\s+)?(?:to\s+)?(?:a\s+)?(?:call|contact|reach out|message|text|check in|check on|checking in|checking on|follow[- ]?up)\b/i,
  /\b(?:i|we|he|she|they)(?:'d| would| will)\s+like\s+(?:(?:someone|you|the team|the pastor)\s+)?(?:to\s+)?(?:a\s+)?(?:call|contact|reach out|message|text|check in|check on|follow[- ]?up)\b/i,
  /\b(?:i don't mind|i do not mind)\s+(?:someone\s+)?(?:calling|checking(?: in| on)?|reaching out|contacting|messaging|texting|receiving a message)\b/i,
  /\b(?:he|she|they|i|we|the visitor|visitor)\s+(?:said|says|told us|asked|mentioned)\s+(?:that\s+)?(?:he|she|they|i|we)?\s*(?:would like|wants|want|would appreciate|is happy for us|is okay with)\s+(?:someone\s+)?(?:to\s+)?(?:call|contact|reach out|message|text|check in|check on|follow[- ]?up)\b/i,
  /\b(?:he|she|they|i|we|the visitor|visitor)\s+(?:said|says|told us|asked|mentioned)\s+(?:that\s+)?(?:you|someone|the pastor|the team)\s+(?:may|can|could|should)\s+(?:call|contact|reach out|message|text|check in|follow[- ]?up)\b/i,
  /\b(?:asked|requested)\s+(?:someone|the pastor|the team|us)\s+to\s+(?:call|contact|reach out|message|text|check in|check on|follow[- ]?up)\b/i,
  /\b(?:i am|i'm|we are|we're|he is|she is|they are)\s+(?:happy|okay|comfortable)\s+(?:with|for)\s+(?:someone\s+)?(?:to\s+)?(?:call|contact|reach out|message|text|check in)\b/i,
  /\b(?:i am|i'm|we are|we're|he is|she is|they are)\s+(?:happy|okay|comfortable)\s+with\s+(?:someone\s+)?(?:calling|contacting|reaching out|messaging|texting|checking in|checking on)\b/i,
  /\b(?:yes|yeah|sure|okay|of course),?\s+(?:you can|someone can|please)\s+(?:call|contact|reach out|message|text|check in)\b/i,
  /\b(?:someone|the pastor|the team|you)\s+can\s+(?:call|contact|reach out|message|text|check in|check on|follow[- ]?up)\b/i
];

export function classifyExplicitContactStatement(note) {
  const value=String(note||'').replace(/\s+/g,' ').trim();
  if(!value)return 'not_stated';
  const declined=DECLINED.some(pattern=>pattern.test(value));
  const agreed=AGREED.some(pattern=>pattern.test(value));
  const notAsked=NOT_ASKED.some(pattern=>pattern.test(value));
  if(declined&&agreed)return 'conflict';
  if(notAsked)return declined||agreed?'conflict':'not_asked';
  if(NEUTRAL.some(pattern=>pattern.test(value)))return 'unclear';
  if(!declined&&!agreed)return 'not_stated';
  return declined?'declined':'agreed';
}

export function isContactPreferenceConflict(note, selectedPreference) {
  const stated=classifyExplicitContactStatement(note);
  const selected=selectedPreference==='yes'?'agreed':
    selectedPreference==='no'?'declined':
    selectedPreference==='not_asked'?'not_asked':'invalid';
  return stated==='conflict'||
    (stated==='unclear'&&selected!=='not_asked')||
    (stated!=='not_stated'&&stated!=='unclear'&&selected!==stated);
}
