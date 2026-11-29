// lib/aria/firstTimerEvidence.js
const clean = (value, max = 1200) => String(value ?? '').replace(/\u0000/g, '').trim().slice(0, max);
const sensitivePattern = /\b(medical|hospital|diagnos(?:is|ed)|medication|treatment|surgery|operation|blood pressure|diabetes|asthma|stroke|chronic condition|disabilit(?:y|ies)|special needs|autis(?:m|tic)|adhd|neurodivergen\w*|sick(?:ness)?|disease|abuse|abused|assault|rape|violence|harassment|bullying|trafficking|suicid(?:e|al)|self[ -]?harm|trauma|panic|anxiety|depress(?:ion|ed)|addiction|substance abuse|drug use|alcohol problem|debt|financial hardship|financial problem|money problem|no money|broke|jobless|unemployed|lost my job|school fees|cannot pay|can't pay|rent|food insecurity|hungry|marriage problem|marital|separation|custody|domestic|confidential|secret|illness|cancer|hiv|sti|pregnan(?:t|cy)|miscarriage|infertility|abortion|sexual assault|legal trouble|police case|arrest|court case|prison|immigration|divorce|bereave(?:ment|d)|grieving|passed away|passed on|death|died|funeral|eviction|homelessness|family crisis|family problem|personal issue|personal matter)\b/i;
const emailPattern = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
const phonePattern = /(?:\+?234|0)[\s().-]?(?:70|71|80|81|90|91)\d(?:[\s().-]?\d){7}\b/i;
const addressPattern = /\b\d{1,4}\s+[A-Z][A-Za-z'-]+(?:\s+[A-Z][A-Za-z'-]+){0,3}\s+(?:street|st|road|rd|avenue|ave|close|crescent|drive|estate|lane|way)\b/i;
const identityNumberPattern = /\b(?:nin|bvn|national identity|bank verification number|account number)\s*(?:number|no\.?)?\s*(?:is\s*)?[:#-]?\s*\d{8,12}\b/i;

export function getFirstTimerSensitiveSummary(value) {
  const source=clean(value,1200);
  const prayerPositive=/\b(?:please\s+pray|kindly\s+pray|pray(?:ing)?\s+for\s+(?:me|us|him|her|them|my|our)|prayers?\s+for\s+(?:me|us|him|her|them|my|our)|(?:i|we|he|she|they)\s+(?:need|needs|want|wants|would\s+like|would\s+appreciate|could\s+use)\s+(?:some\s+)?prayers?|(?:i|we|he|she|they)\s+(?:want|wants|would\s+like|need)\s+(?:the\s+church|someone|you|the\s+team|the\s+pastor)\s+to\s+pray\s+for\s+(?:me|us|him|her|them|my|our)|(?:i|we|he|she|they)\s+(?:have|has|would like to share|want to share)\s+(?:a\s+)?prayer\s+request|asking\s+for\s+prayer|asked\s+for\s+prayer|(?:please|kindly)\s+(?:keep|remember|include)\s+(?:me|us|him|her|them|my|our)\s+in\s+(?:your\s+)?prayers?)\b/i.test(source);
  const prayerNegative=/\b(?:no|not|don't|do\s+not|doesn't|does\s+not|didn't|did\s+not|never|without)\s+(?:(?:need|want|require|have)\s+)?(?:any\s+)?(?:need\s+for\s+)?(?:a\s+)?(?:prayer|prayers|prayer\s+request)\b|\bnot\s+asking\s+for\s+prayer\b|\bno\s+prayer\s+request\b/i.test(source);
  const prayerDetected=prayerPositive||(/\bprayer\s+requests?\b/i.test(source)&&!prayerNegative);
  const supportPositive=/\b(?:please\s+)?(?:help|support|assist)\s+(?:me|us|him|her|them)\b|\b(?:i|we|he|she|they)\s+(?:need|needs|would\s+appreciate|could\s+use|are\s+asking\s+for)\s+(?:some\s+)?(?:help|support|assistance)\b|\b(?:requesting|asked\s+for|asking\s+for)\s+(?:some\s+)?(?:help|support|assistance)\b/i.test(source);
  const supportNegative=/\b(?:no|not|don't|do\s+not|doesn't|does\s+not|didn't|did\s+not|never|without)\s+(?:(?:need|want|require|have)\s+)?(?:any\s+)?(?:need\s+for\s+)?(?:help|support|assistance)\b|\b(?:no|not)\s+(?:help|support|assistance)\s+(?:is\s+)?needed\b|\bnot\s+asking\s+for\s+(?:help|support|assistance)\b/i.test(source);
  const supportConflict=supportPositive&&supportNegative;
  const prayerSensitive=prayerDetected;
  const directPersonalData=emailPattern.test(source)||phonePattern.test(source)||addressPattern.test(source)||identityNumberPattern.test(source);
  return {
    restricted:sensitivePattern.test(source)||prayerSensitive||directPersonalData,
    prayer_request:prayerPositive&&!prayerNegative,
    prayer_sensitive:prayerDetected,
    prayer_conflict:prayerDetected&&prayerNegative,
    support_request:supportPositive&&!supportNegative,
    support_conflict:supportConflict,
    direct_personal_data:directPersonalData
  };
}
