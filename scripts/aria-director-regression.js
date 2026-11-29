import fs from'fs';
import path from'path';

const root=process.cwd();
const read=p=>fs.readFileSync(path.join(root,p),'utf8');

const required=[
 ['lib/aria/directorEngine.js','ARIA_DIRECTOR_CORE_VERSION','getDirectorBriefing','directorAnswerInstructions','reconcileAttendanceCandidate','choosePrimary'],
 ['lib/aria/capabilityRegistry.js','get_director_briefing'],
 ['lib/aria/capabilityEngine.js','getDirectorBriefing','case\'get_director_briefing\''],
 ['lib/aria/commandEngine.js','get_director_briefing','what matters most','brief current organization state'],
 ['lib/aria/conversationEngine.js','directorAnswerInstructions','Canonical ARIA Director state','get_director_briefing'],
 ['lib/aria/conversationState.js','get_director_briefing','state.director','human_focus'],
 ['pages/api/aria/daily.js','getDirectorBriefing','director','peopleAddedLast7Days'],
 ['lib/aria/director.js','getDirectorBriefing','briefing'],
 ['lib/aria/priorityQueue.js','ATTENTION_OBSERVATION_TYPES_SQL','ACTIONABLE_OBSERVATION_TYPES'],
 ['lib/aria/actionableObservationTypes.js','SCAN_REVIEW_REQUIRED','ARIA_PROCESSING_FAILURE','CONFLICT','DATA_INTEGRITY','SECURITY_REVIEW'],
 ['lib/aria/corePersonality.js','synchronized intelligence','one organizational mind'],
 ['pages/aria.js','todayInsight','daily.director?.primary_focus']

];

const actionable=read('lib/aria/actionableObservationTypes.js');
const director=read('lib/aria/directorEngine.js');
if(actionable.includes('UNUSUAL_ABSENCE')||actionable.includes('ATTENDANCE_NOT_OBSERVED'))throw new Error('Attendance non-observation must remain evidence, not an actionable work item.');
if(!director.includes("const meaningfulObservationLoad = n(operations.meaningful_observations||0);")||
   !director.includes("const signalSaturation = activePeople>0 && (actionLoad>activePeople*1.5 || meaningfulObservationLoad>activePeople*2);")) {
 throw new Error('Director primary focus must measure decision-worthy observations, not all background observations.');
}
if(!director.includes("const meaningfulObservationLoad=n(core.operations.meaningful_observations);")||
   !director.includes("actionLoad>people*1.5 || meaningfulObservationLoad>people*2")||
   !director.includes('background observations remain part of ARIA’s memory')) {
 throw new Error('Director insight must distinguish actionable observations from background organizational memory.');
}
if(!director.includes("COALESCE(action_metadata->>'kind','')<>'new_person_welcome'")||
   !director.includes("COALESCE(action_metadata->>'kind','')<>'scan_review_required'")||
   director.includes("IN('scan_review_required','aria_processing_failure','system_integrity','security_review','data_integrity')")) {
 throw new Error('Legacy visitor welcomes and scan-review action projections must not inflate the director action load; current scan review count comes from pending review records.');
}

for(const [file,...needles] of required){
 const content=read(file);
 for(const needle of needles){
  if(!content.includes(needle))throw new Error(file+' is missing '+needle);
 }
}

const packageJson=JSON.parse(read('package.json'));
if(!packageJson.scripts?.['test:aria-director'])throw new Error('Missing test:aria-director script');
if(!String(packageJson.scripts?.test??'').includes('test:aria-conversation'))throw new Error('Main test script regression');
if(!String(packageJson.scripts?.['test:aria']??'').includes('test:aria-director'))throw new Error('test:aria does not include director regression');

console.log('ARIA director architecture regression passed.');
