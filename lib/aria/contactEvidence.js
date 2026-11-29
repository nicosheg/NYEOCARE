// lib/aria/contactEvidence.js

const DECLINED = [
  /\b(?:don't|do not|never|please don't|please do not|rather not)\s+(?:call|contact|reach out|message|text|follow[- ]?up|check in)\b/i,
  /\b(?:no calls?|no messages?|no follow[- ]?up|do not contact|don't contact|not interested in being contacted|please leave me alone)\b/i,
  /\b(?:he|she|they|i|we|the visitor|visitor)\s+(?:said|says|told us|asked|mentioned)\s+(?:that\s+)?(?:he|she|they|i|we)?\s*(?:doesn't|does not|don't|do not|wouldn't|would not)\s+want\s+(?:anyone\s+)?(?:to\s+)?(?:call|contact|reach out|message|text|follow[- ]?up)\b/i,
  /\b(?:doesn't|does not|don't|do not|wouldn't|would not)\s+want\s+(?:anyone\s+)?(?:calling|contacting|messaging|texting|checking in)\b/i,
  /\b(?:i|we|he|she|they)\s+(?:am|are|is)\s+not\s+comfortable\s+being\s+(?:contacted|called|messaged|texted)\b/i,
  /\b(?:no need|no reason)\s+to\s+(?:call|contact|reach out|message|text|follow[- ]?up)\b/i
];

const AGREED = [
  /\b(?:please call me|call me (?:tomorrow|later|next week|after)|you can call me|feel free to call|text me|message me|whatsapp me)\b/i,
  /\b(?:you can|please|feel free to|happy for you to|i(?:'d| would) like (?:you to )?|i(?:'d| would) appreciate (?:someone )?(?:to )?)\s*(?:call|contact|reach out|message|text|check in|follow[- ]?up)\b/i,
  /\b(?:i don't mind|i do not mind)\s+(?:someone\s+)?(?:calling|checking|reaching out|contacting|messaging|texting)\b/i,
  /\b(?:he|she|they|i|we|the visitor|visitor)\s+(?:said|says|told us|asked|mentioned)\s+(?:that\s+)?(?:he|she|they|i|we)?\s*(?:would like|wants|want|would appreciate|is happy for us|is okay with)\s+(?:someone\s+)?(?:to\s+)?(?:call|contact|reach out|message|text|check in|follow[- ]?up)\b/i,
  /\b(?:i am|i'm|we are|we're|he is|she is|they are)\s+(?:happy|okay|comfortable)\s+(?:with|for)\s+(?:someone\s+)?(?:to\s+)?(?:call|contact|reach out|message|text|check in)\b/i,
  /\b(?:yes|yeah|sure|okay|of course),?\s+(?:you can|someone can|please)\s+(?:call|contact|reach out|message|text|check in)\b/i
];

export function classifyExplicitContactStatement(note) {
  const value=String(note||'').replace(/\s+/g,' ').trim();
  if(!value)return 'unclear';
  const declined=DECLINED.some(pattern=>pattern.test(value));
  const agreed=AGREED.some(pattern=>pattern.test(value));
  if(declined===agreed)return 'unclear';
  return declined?'declined':'agreed';
}
