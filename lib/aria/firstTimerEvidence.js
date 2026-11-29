// lib/aria/firstTimerEvidence.js
const clean = (value, max = 1200) => String(value ?? '').replace(/\u0000/g, '').trim().slice(0, max);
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
