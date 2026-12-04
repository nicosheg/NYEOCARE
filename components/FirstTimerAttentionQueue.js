// components/FirstTimerAttentionQueue.js
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/router';
import { getClientSession } from '../lib/clientSession';
import ModalPortal from './ModalPortal';

const INTENTIONS = [
  ['just_visiting','Just visiting'],
  ['exploring_church','Exploring the church'],
  ['looking_for_church','Looking for a church to belong to'],
  ['invited_by_someone','Invited by someone'],
  ['other_or_unsure','Other / not sure'],
  ['prefer_not_to_say','Prefer not to say']
];
const PREFERENCES = [
  ['yes',"Yes, I'd appreciate that."],
  ['no','No, thank you.'],
  ['not_asked',"We haven't asked yet."]
];
const statusLabel = status => status==='in_progress'?'In progress':status==='completed'?'Completed':status==='dismissed'?'Dismissed':'Waiting';
const makeRequestId = () => globalThis.crypto?.randomUUID?.() || 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,c=>{const r=Math.random()*16|0;return(c==='x'?r:(r&3|8)).toString(16)});


const stepStateLabel = step => step?.status === 'completed' ? 'Done' : step?.status === 'dismissed' ? 'Dismissed' : 'Waiting';
function safeInternalPath(value) {
  const path = String(value || '/');
  return path.startsWith('/') && !path.startsWith('//') && !/[\r\n]/.test(path) ? path : '/';
}
function FirstTimerNotificationStack({items,onOpen,expanded,onToggle,variant='inline',canToggle=true}) {
  const touchStartY = useRef(null);
  const didSwipeRef = useRef(false);
  const onTouchStart = event => {
    touchStartY.current = event.touches?.[0]?.clientY ?? null;
    didSwipeRef.current = false;
  };
  const onTouchEnd = event => {
    const endY = event.changedTouches?.[0]?.clientY;
    const didSwipe = Number.isFinite(touchStartY.current) &&
      Number.isFinite(endY) && !expanded && touchStartY.current-endY>26;
    if (didSwipe) {
      didSwipeRef.current = true;
      onToggle();
    }
    touchStartY.current = null;
  };
  const openItem = item => {
    if (didSwipeRef.current) {
      didSwipeRef.current = false;
      return;
    }
    onOpen(item);
  };
  const onWheel = event => { if (!expanded && event.deltaY < -6) onToggle(); };
  if (!items?.length) return null;
  const preview=items.slice(0,3), additional=Math.max(0,items.length-preview.length), headline=items[0];
  return <div className={'ftStackSurface ftStackSurface-'+variant} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd} onWheel={onWheel}>
    {!expanded ? <>
      <div className="ftStackDeck" aria-label={items.length+' first-timer notifications'}>
        {preview.slice(1).reverse().map((item,index)=>{
          const layer=preview.length-1-index;
          return <div key={item.id} className={'ftStackLayer ftStackLayer-'+layer} aria-hidden="true"/>;
        })}
        <button type="button" className="ftStackFront" onClick={()=>openItem(headline)} aria-label={'Open first-timer care for '+headline.person_name}>
          <span className="ftStackIcon" aria-hidden="true">✦</span>
          <span className="ftStackFrontCopy"><span>FIRST-TIMER · SHARED CARE</span><strong>{headline.person_name}</strong><small>Step 1 {stepStateLabel(headline.step1)} · Step 2 {stepStateLabel(headline.step2)}</small></span>
          <span className="ftStackFrontArrow" aria-hidden="true">↗</span>
        </button>
        {additional>0&&<span className="ftStackMore">+{additional} more</span>}
      </div>
      <div className="ftStackHint"><span>{items.length} {items.length===1?'visitor':'visitors'} {items.length===1?'needs':'need'} attention</span>
        {canToggle&&items.length>1&&<button type="button" onClick={onToggle} aria-expanded="false">Swipe up · View all</button>}
      </div>
    </> : <>
      <div className="ftExpandedList" aria-label="All first-timer notifications">
        {items.map(item=><button type="button" className="ftExpandedNotification" key={item.id} onClick={()=>openItem(item)} aria-label={'Open person journey for '+item.person_name}>
          <span className="ftExpandedCopy"><span className="ftExpandedEyebrow">FIRST-TIMER · {item.session_name||'Service'}</span><strong>{item.person_name}</strong><small>Step 1 {stepStateLabel(item.step1)} · Step 2 {stepStateLabel(item.step2)}</small></span>
          <span className={'ftExpandedStatus ftExpandedStatus-'+item.status}>{item.status==='in_progress'?'In progress':item.status==='completed'?'Completed':item.status==='dismissed'?'Dismissed':'Waiting'}<b aria-hidden="true">↗</b></span>
        </button>)}
      </div>
      {canToggle&&<button type="button" className="ftStackCollapse" onClick={onToggle} aria-expanded="true">Show less</button>}
    </>}
  </div>;
}

export default function FirstTimerAttentionQueue({compact=false,focusJourneyId=null,focusPersonId=null,detailOnly=false,backTo='/'}) {
  const router=useRouter();
  const [items,setItems]=useState([]);
  const [operator,setOperator]=useState(null);
  const [selected,setSelected]=useState(null);
  const [intent,setIntent]=useState('');
  const [note,setNote]=useState('');
  const [preference,setPreference]=useState('');
  const [busy,setBusy]=useState('');
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [showHistory,setShowHistory]=useState(false);
  const [expanded,setExpanded]=useState(false);
  const [toastExpanded,setToastExpanded]=useState(false);
  const focusedJourneyRef=useRef('');
  const pendingRequestIds=useRef({});
  const requestSequence=useRef(0);

  const load=useCallback(async(silent=false)=>{
    const sequence=++requestSequence.current;
    if(!silent)setLoading(true);
    try{
      const auth=await getClientSession();
      if(!auth?.access_token)throw new Error('Sign in again to view first-timer attention.');
      const response=await fetch('/api/aria/first-timer'+((showHistory||focusJourneyId)?'?status=all':''),{
        headers:{Authorization:'Bearer '+auth.access_token},
        cache:'no-store'
      });
      const body=await response.json().catch(()=>({}));
      if(sequence!==requestSequence.current)return;
      if(!response.ok||body.success!==true)throw new Error(body.error||'First-timer attention could not be loaded.');
      const next=Array.isArray(body.items)?body.items:[];
      setItems(next);setOperator(body.operator||null);setError('');
      setSelected(current=>current?next.find(item=>String(item.id)===String(current.id))||null:null);
    }catch(e){if(sequence!==requestSequence.current)return;if(!silent)setError(e.message||'First-timer attention could not be loaded.')}
    finally{if(sequence===requestSequence.current&&!silent)setLoading(false)}
  },[showHistory,focusJourneyId]);

  useEffect(()=>{load();const timer=setInterval(()=>load(true),15000);return()=>clearInterval(timer)},[load]);
  useEffect(()=>{
    if(!focusJourneyId||!items.length)return;
    const target=items.find(item=>String(item.id)===String(focusJourneyId)&&(!focusPersonId||String(item.person_id)===String(focusPersonId)));
    if(!target)return;
    if(focusedJourneyRef.current!==String(target.id)){
      focusedJourneyRef.current=String(target.id);
      setSelected(target);setIntent(target.step1?.visit_intention||'');setNote(target.note||'');
      setPreference(target.step2?.contact_preference||'');setNotice('');setError('');
    }else setSelected(current=>current?target:current);
  },[focusJourneyId,focusPersonId,items]);


  // Keep a claim alive only while its owner is actively viewing this visitor.
  // Hidden tabs stop renewing, so abandoned work becomes available after the 3-minute lease.
  useEffect(()=>{
    const journeyId=selected?.id;
    const actorId=operator?.id;
    const heldSteps=['understand','contact'].filter(step=>
      Boolean(selected?.claims?.[step]?.actor_id)&&String(selected.claims[step].actor_id)===String(actorId)
    );
    if(!journeyId||!actorId||!heldSteps.length)return;
    let active=true;
    const renew=async()=>{
      if(typeof document!=='undefined'&&document.visibilityState!=='visible')return;
      try{
        const auth=await getClientSession();
        if(!active||!auth?.access_token)return;
        const responses=await Promise.all(heldSteps.map(step=>fetch('/api/aria/first-timer',{
          method:'POST',
          headers:{'Content-Type':'application/json',Authorization:'Bearer '+auth.access_token},
          body:JSON.stringify({action:'claim',journey_id:journeyId,step})
        })));
        if(!active)return;
        if(responses.some(response=>!response.ok))await load(true);
      }catch{if(active)await load(true)}
    };
    const timer=setInterval(renew,45000);
    return()=>{active=false;clearInterval(timer)};
  },[selected?.id,operator?.id,selected?.claims?.understand?.actor_id,selected?.claims?.contact?.actor_id,load]);

  const request=async(payload)=>{
    const auth=await getClientSession();
    if(!auth?.access_token)throw new Error('Your sign-in session expired. Sign in again.');
    const response=await fetch('/api/aria/first-timer',{
      method:'POST',
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+auth.access_token},
      body:JSON.stringify(payload)
    });
    const body=await response.json().catch(()=>({}));
    if(!response.ok||body.success!==true){
      const error=new Error(body.error||'The first-timer change could not be saved.');
      error.status=response.status;error.code=body.code;error.claimOwner=body.claim_owner;
      throw error;
    }
    return body;
  };

  const openItem=item=>{
    if(!item?.person_id){setError('This visitor does not have a valid person journey to open.');return;}
    const from=typeof router.asPath==='string'?router.asPath:'/';
    void router.push({pathname:'/person/[id]',query:{id:String(item.person_id),first_timer:String(item.id),from}})
      .catch(error=>setError(error?.message||'The person journey could not be opened.'));
  };

  const releaseClaims=async(item)=>{
    if(!item?.id)return;
    const auth=await getClientSession().catch(()=>null);
    if(!auth?.access_token)return;
    for(const step of ['understand','contact']){
      fetch('/api/aria/first-timer',{
        method:'POST',
        headers:{'Content-Type':'application/json',Authorization:'Bearer '+auth.access_token},
        body:JSON.stringify({action:'release',journey_id:item.id,step})
      }).catch(()=>{});
    }
  };

  const closeItem=()=>{
    const current=selected;
    if(current)void releaseClaims(current);
    if(detailOnly){void router.push(safeInternalPath(backTo));return;}
    setSelected(null);setNotice('');setError('');
  };

  const ownsStepClaim=step=>{
    const actorId=selected?.claims?.[step]?.actor_id;
    return Boolean(actorId)&&String(actorId)===String(operator?.id);
  };
  const anotherOperatorHasStep=step=>{
    const actorId=selected?.claims?.[step]?.actor_id;
    return Boolean(actorId)&&String(actorId)!==String(operator?.id);
  };

  const startStep=async step=>{
    if(!selected||busy)return;
    if(anotherOperatorHasStep(step)){
      setError((selected.claims?.[step]?.actor_name||'Another operator')+' is handling this step. Take over only when you have agreed to do so.');
      return;
    }
    setBusy('claim:'+step);setError('');setNotice('');
    try{
      await request({action:'claim',journey_id:selected.id,step});
      setNotice(step==='understand'?'You are handling Step 1. Step 2 remains independently available.':'You are handling Step 2. Step 1 remains independently available.');
      await load(true);
    }catch(e){setError(e.message||'This step could not be started.');await load(true)}
    finally{setBusy('')}
  };

  const takeOver=async(step)=>{
    if(!selected||busy)return;
    setBusy('takeover:'+step);setError('');setNotice('');
    try{
      await request({action:'claim',journey_id:selected.id,step,take_over:true});
      setNotice('You can now continue this step.');await load(true);
    }catch(e){setError(e.message||'This step could not be taken over.')}
    finally{setBusy('')}
  };

  const saveStep=async(step,status='completed')=>{
    if(!selected||busy)return;
    const claim=selected.claims?.[step];
    if(!claim){
      setError('Start this step before saving. Your claim applies only to this step.');
      return;
    }
    if(String(claim.actor_id)!==String(operator?.id)){
      setError((claim.actor_name||'Another operator')+' is handling this step. Take over before saving.');
      return;
    }
    setBusy(step);setError('');setNotice('');
    let requestId=null;
    try{
      const payload={
        action:'save_step',journey_id:selected.id,step,status
      };
      if(step==='understand'&&status==='completed'){
        payload.visit_intention=intent;
        payload.note=note;
        payload.clear_note=note.trim()===''&&Boolean(selected.note);
      }
      if(step==='contact'&&status==='completed')payload.contact_preference=preference;
      const fingerprint=JSON.stringify(payload);
      const pending=pendingRequestIds.current[step];
      requestId=pending?.fingerprint===fingerprint?pending.id:makeRequestId();
      pendingRequestIds.current[step]={fingerprint,id:requestId};
      await request({...payload,request_id:requestId});
      if(pendingRequestIds.current[step]?.id===requestId)delete pendingRequestIds.current[step];
      setNotice(step==='understand'?'Your notes and understanding have been saved.':'The contact preference has been recorded.');
      await load(true);
    }catch(e){
      setError(e.message||'The step could not be saved safely. Retrying the unchanged answer will reuse the same request identifier.');
      if(e.status===409)await load(true);
    }finally{setBusy('')}
  };

  if(!detailOnly&&items.length===0&&!loading&&!error&&!showHistory)return null;
  const activeItems=items.filter(item=>item.status==='waiting'||item.status==='in_progress');
  const sectionItems=showHistory?items:activeItems;
  const openCount=activeItems.filter(item=>item.status==='waiting').length;
  const inProgressCount=activeItems.filter(item=>item.status==='in_progress').length;

  return <section className={detailOnly?'firstTimerQueue ftDetailOnly':compact?'firstTimerQueue firstTimerQueueCompact':'firstTimerQueue'} aria-label="First-timer attention">
    {!detailOnly&&<>
      {compact&&!selected&&activeItems.length>0&&<ModalPortal><aside className={'ftArrivalToast '+(toastExpanded?'ftArrivalToastExpanded':'')} role="region" aria-label="First-timer notifications" aria-live="polite">
        <div className="ftArrivalToastHeader"><div><span>ARIA · SHARED ATTENTION</span><strong>{activeItems.length} {activeItems.length===1?'visitor needs':'visitors need'} attention</strong></div><span className="ftArrivalLive">LIVE</span></div>
        <FirstTimerNotificationStack items={activeItems} expanded={toastExpanded} onToggle={()=>setToastExpanded(value=>!value)} onOpen={openItem} variant="toast"/>
      </aside></ModalPortal>}
      <header className="ftHeader">
        <div className="ftHeading"><span className="ftEyebrow">ARIA · SHARED ATTENTION</span><h3>First-timer care</h3><p>{activeItems.length?openCount+' waiting · '+inProgressCount+' in progress':'No first-timer interactions waiting.'}</p></div>
        <button type="button" className="ftHistory" onClick={()=>{setShowHistory(value=>!value);setExpanded(false)}}>{showHistory?'Open queue':'History'}</button>
      </header>
      {error&&!selected&&<div className="ftError" role="alert">{error}<button type="button" onClick={()=>load()}>Retry</button></div>}
      {!error&&loading&&items.length===0&&<div className="ftLoading">Checking for first-time visitors…</div>}
      {!loading&&!error&&sectionItems.length===0&&<div className="ftEmpty">{showHistory?'No first-timer history yet.':'New first-timer interactions will appear here after attendance is saved.'}</div>}
      {sectionItems.length>0&&<FirstTimerNotificationStack items={sectionItems} expanded={showHistory||expanded} onToggle={()=>setExpanded(value=>!value)} onOpen={openItem} variant="inline" canToggle={!showHistory}/>}
      {showHistory&&items.length>0&&<small className="ftHistoryHint">Completed and dismissed interactions remain distinguishable in this history.</small>}
    </>}
    {detailOnly&&selected&&<section className="ftDetailPage"><div className="ftDetailPanel">
      <div className="ftDetailBar"><span>PERSON JOURNEY · FIRST-TIMER CARE</span><button type="button" onClick={closeItem}>← Back to ARIA Today</button></div>
              <header className="ftModalHeader">
          <div><span className="ftEyebrow">ARIA · FIRST-TIMER CARE</span><h2 id="ftTitle">First recorded visit for {selected.person_name}</h2><p>Let's help make this visit meaningful. This is the first recorded attendance in NYEOCARE, not proof of their first-ever visit.</p></div>
        </header>

        {(notice||error)&&<div className={error?'ftError':'ftNotice'} role="status">{error||notice}</div>}

        <div className="ftSteps">
          <section className="ftStep">
            <div className="ftStepHeading"><span>STEP 1</span><strong>Understand {selected.person_name}</strong><em>{statusLabel(selected.step1?.status||'unanswered')}</em></div>
            {!ownsStepClaim('understand')&&!anotherOperatorHasStep('understand')&&selected.step1?.status!=='dismissed'&&<button type="button" className="ftStartStep" disabled={busy!==''} onClick={()=>startStep('understand')}>{busy==='claim:understand'?'Starting…':selected.step1?.status==='completed'?'Edit Step 1':'Start Step 1'}</button>}
            {ownsStepClaim('understand')&&<div className="ftOwnClaim">You are handling Step 1. This does not reserve Step 2.</div>}
            <p className="ftPrompt">Have a friendly conversation to understand what brought {selected.person_name.split(' ')[0]} today. You could ask:</p>
            <blockquote>"{selected.person_name.split(' ')[0]}, we'd love to know, are you just visiting today, looking for a church to call home, or exploring what we're about?"</blockquote>
            <label className="ftFieldLabel">What best describes the visitor's response?</label>
            <div className="ftChoices">
              {INTENTIONS.map(([value,label])=><label className={'ftChoice '+(intent===value?'ftChoiceSelected':'')} key={value}><input type="radio" name={'intent-'+selected.id} checked={intent===value} onChange={()=>setIntent(value)} disabled={!ownsStepClaim('understand')||selected.step1?.status==='dismissed'}/><span>{label}</span></label>)}
            </div>
            <label className="ftFieldLabel" htmlFor={'ft-note-'+selected.id}>Anything else worth remembering? <span>(Optional)</span></label>
            {selected.note_hidden?<p className="ftPrivateNote">A private note was recorded by another authorised operator. Its contents are restricted to its author and authorised leadership.</p>:<textarea id={'ft-note-'+selected.id} value={note} onChange={event=>setNote(event.target.value)} disabled={!ownsStepClaim('understand')||selected.step1?.status==='dismissed'} maxLength={1200} rows={3} placeholder="A short note, if useful. Leave blank when there is nothing else to remember."/>}
            <div className="ftStepActions">
              <button type="button" className="ftPrimary" disabled={busy!==''||!ownsStepClaim('understand')||!intent||selected.step1?.status==='dismissed'||(selected.step1?.status==='completed'&&intent===selected.step1?.visit_intention&&note===(selected.note||''))} onClick={()=>saveStep('understand','completed')}>{busy==='understand'?'Saving…':selected.step1?.status==='completed'?'Update understanding':'Done — continue'}</button>
              <button type="button" className="ftTextButton" disabled={busy!==''||!ownsStepClaim('understand')||['completed','dismissed'].includes(selected.step1?.status)} onClick={()=>saveStep('understand','dismissed')}>Dismiss this step</button>
            </div>
            {selected.claims?.understand&&String(selected.claims.understand.actor_id)!==String(operator?.id)&&<div className="ftClaim"> {selected.claims.understand.actor_name||'Another operator'} is handling this step. <button type="button" onClick={()=>takeOver('understand')}>{busy==='takeover:understand'?'Taking over…':'Take over'}</button></div>}
            {selected.interpretation&&<div className="ftInterpretation"><strong>ARIA understanding · {selected.interpretation.status==='understood'?'Understood':selected.interpretation.status==='interpretation_pending'?'Waiting to interpret':'Human review needed'}</strong><span>{selected.interpretation.status==='understood'?'The recorded response has a grounded interpretation.':(selected.interpretation.uncertainties||[]).join(' ')||'ARIA is not confident enough to make a recommendation.'}</span></div>}
          </section>

          <section className="ftStep">
            <div className="ftStepHeading"><span>STEP 2</span><strong>Respect {selected.person_name.split(' ')[0]}'s preference</strong><em>{statusLabel(selected.step2?.status||'unanswered')}</em></div>
            {!ownsStepClaim('contact')&&!anotherOperatorHasStep('contact')&&selected.step2?.status!=='dismissed'&&<button type="button" className="ftStartStep" disabled={busy!==''} onClick={()=>startStep('contact')}>{busy==='claim:contact'?'Starting…':selected.step2?.status==='completed'?'Edit Step 2':'Start Step 2'}</button>}
            {ownsStepClaim('contact')&&<div className="ftOwnClaim">You are handling Step 2. This does not reserve Step 1.</div>}
            <p className="ftPrompt">Would you be comfortable with someone from our team reaching out to you after today?</p>
            <div className="ftChoices">
              {PREFERENCES.map(([value,label])=><label className={'ftChoice '+(preference===value?'ftChoiceSelected':'')} key={value}><input type="radio" name={'pref-'+selected.id} checked={preference===value} onChange={()=>setPreference(value)} disabled={!ownsStepClaim('contact')||selected.step2?.status==='dismissed'||(selected.step2?.status==='completed'&&selected.step2?.contact_preference!=='not_asked'&&value==='not_asked')}/><span>{label}</span></label>)}
            </div>
            <div className="ftPermissionNote">Only record permission when the visitor explicitly agrees. A phone number or a prayer request is not permission.</div>
            <div className="ftClosingWords">"Thank you for visiting, {selected.person_name.split(' ')[0]}. You're always welcome here."</div>
            <div className="ftStepActions">
              <button type="button" className="ftPrimary" disabled={busy!==''||!ownsStepClaim('contact')||!preference||selected.step2?.status==='dismissed'||(selected.step2?.status==='completed'&&preference===selected.step2?.contact_preference)} onClick={()=>saveStep('contact','completed')}>{busy==='contact'?'Saving…':selected.step2?.status==='completed'?'Update preference':'Save preference'}</button>
              <button type="button" className="ftTextButton" disabled={busy!==''||!ownsStepClaim('contact')||['completed','dismissed'].includes(selected.step2?.status)} onClick={()=>saveStep('contact','dismissed')}>Dismiss this guidance</button>
            </div>
            {selected.claims?.contact&&String(selected.claims.contact.actor_id)!==String(operator?.id)&&<div className="ftClaim">{selected.claims.contact.actor_name||'Another operator'} is handling this step. <button type="button" onClick={()=>takeOver('contact')}>{busy==='takeover:contact'?'Taking over…':'Take over'}</button></div>}
          </section>
        </div>


      <footer className="ftModalFooter"><span>Both steps save independently. No follow-up is created or sent automatically.</span></footer>
    </div></section>}
    {detailOnly&&!selected&&<div className="ftDetailUnavailable" role={error?'alert':'status'}>
      {loading?'Loading this visitor journey…':error||'This first-timer journey is no longer available to your account.'}
      {!loading&&<button type="button" onClick={closeItem}>Back to ARIA Today</button>}
    </div>}
    <style jsx global>{`
      .ftArrivalToast{position:fixed;z-index:13050;right:14px;bottom:calc(88px + env(safe-area-inset-bottom));box-sizing:border-box;width:min(372px,calc(100vw - 28px));max-height:min(58vh,460px);overflow-y:auto;padding:11px 12px 10px;border:1px solid rgba(214,184,106,.34);border-radius:20px;background:linear-gradient(150deg,rgba(20,34,56,.97),rgba(8,16,31,.98));color:#f4f2ec;box-shadow:0 18px 58px rgba(0,0,0,.4),inset 0 1px 0 rgba(255,255,255,.07);backdrop-filter:blur(22px);-webkit-backdrop-filter:blur(22px);animation:ftArrivalIn .26s cubic-bezier(.2,.8,.2,1)}
      .ftArrivalToastExpanded{max-height:min(70vh,560px)}@keyframes ftArrivalIn{from{opacity:0;transform:translateY(12px) scale(.985)}to{opacity:1;transform:translateY(0) scale(1)}}
      .ftArrivalToastHeader{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:5px}.ftArrivalToastHeader>div{display:grid;gap:3px;min-width:0}.ftArrivalToastHeader>div>span{color:#d6b86a;font-size:7px;letter-spacing:.17em;font-weight:800}.ftArrivalToastHeader strong{font-size:11px;line-height:1.3}
      .ftArrivalLive{flex:0 0 auto;padding:4px 7px;border:1px solid rgba(127,191,154,.2);border-radius:999px;background:rgba(127,191,154,.07);color:#a9dfbe;font-size:7px;letter-spacing:.12em;font-weight:800}
      .ftStackSurface{width:100%;min-width:0}.ftStackDeck{position:relative;height:105px;margin:4px 0 0;touch-action:pan-y;user-select:none;-webkit-user-select:none}
      .ftStackLayer{position:absolute;top:19px;left:6%;width:88%;height:72px;border:1px solid rgba(214,184,106,.12);border-radius:16px;background:linear-gradient(145deg,rgba(255,255,255,.11),rgba(255,255,255,.035));box-shadow:0 7px 18px rgba(0,0,0,.16);pointer-events:none}
      .ftStackLayer-1{top:10px;left:3%;width:94%;opacity:.74}.ftStackLayer-2{top:20px;left:6%;width:88%;opacity:.44}
      .ftStackFront{position:absolute;z-index:3;top:0;left:0;box-sizing:border-box;width:100%;min-width:0;min-height:75px;display:flex;align-items:center;gap:10px;padding:10px 12px;border:1px solid rgba(214,184,106,.38);border-radius:17px;background:linear-gradient(125deg,rgba(28,45,69,.99),rgba(12,24,43,.99));color:#f5f4ef;text-align:left;box-shadow:0 12px 28px rgba(0,0,0,.26),inset 0 1px 0 rgba(255,255,255,.08);cursor:pointer}
      .ftStackFront:focus-visible,.ftStackHint button:focus-visible,.ftExpandedNotification:focus-visible{outline:2px solid rgba(232,212,154,.8);outline-offset:3px}
      .ftStackIcon{flex:0 0 32px;width:32px;height:32px;display:grid;place-items:center;border:1px solid rgba(214,184,106,.26);border-radius:11px;background:rgba(214,184,106,.1);color:#f0dfaf;font-size:17px}
      .ftStackFrontCopy{display:grid;gap:3px;flex:1;min-width:0}.ftStackFrontCopy>span{color:#d6b86a;font-size:7px;letter-spacing:.12em;font-weight:800}.ftStackFrontCopy strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;font-weight:750;line-height:1.25}.ftStackFrontCopy small{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:rgba(255,255,255,.58);font-size:8px;line-height:1.3}.ftStackFrontArrow{flex:0 0 auto;color:#e8d49a;font-size:16px}
      .ftStackMore{position:absolute;z-index:4;right:9px;bottom:0;padding:4px 8px;border:1px solid rgba(214,184,106,.25);border-radius:999px;background:#172740;color:#f0dfaf;font-size:8px;font-weight:750;box-shadow:0 4px 12px rgba(0,0,0,.22)}
      .ftStackHint{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:1px;color:rgba(255,255,255,.44);font-size:8px;line-height:1.35}.ftStackHint button,.ftStackCollapse{min-height:32px;padding:0 7px;border:0;background:transparent;color:#e6d39e;font-size:8px;font-weight:700;cursor:pointer;white-space:nowrap}
      .ftExpandedList{display:grid;gap:6px;max-height:44vh;overflow:auto;padding:4px 1px 2px;overscroll-behavior:contain}.ftExpandedNotification{box-sizing:border-box;width:100%;min-width:0;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 11px;border:1px solid rgba(255,255,255,.09);border-radius:13px;background:linear-gradient(145deg,rgba(255,255,255,.065),rgba(255,255,255,.025));color:#f5f4ef;text-align:left;cursor:pointer}
      .ftExpandedCopy{display:grid;gap:3px;min-width:0}.ftExpandedEyebrow{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#d6b86a;font-size:7px;letter-spacing:.12em;font-weight:750}.ftExpandedCopy strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;font-weight:700}.ftExpandedCopy small{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:rgba(255,255,255,.5);font-size:8px}
      .ftExpandedStatus{flex:0 0 auto;display:grid;justify-items:end;gap:3px;color:#e8d49a;font-size:8px}.ftExpandedStatus b{font-size:14px;font-weight:500}.ftExpandedStatus-completed{color:#9bd5ae}.ftExpandedStatus-dismissed{color:rgba(255,255,255,.48)}
      .ftStackCollapse{justify-self:end;min-height:34px;margin-top:4px;padding:0 10px;border:1px solid rgba(214,184,106,.2);border-radius:9px;background:rgba(214,184,106,.05)}
      .firstTimerQueue{width:100%;margin:0 0 9px;padding:10px 11px;border:1px solid rgba(214,184,106,.18);border-radius:16px;background:linear-gradient(145deg,rgba(214,184,106,.055),rgba(255,255,255,.012));box-sizing:border-box}.firstTimerQueueCompact{margin:0 0 8px;padding:9px}
      .ftHeader{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:7px}.ftHeading{min-width:0}.ftEyebrow{display:block;color:var(--ny-gold,#d6b86a);font-size:8px;letter-spacing:.17em;font-weight:750}.ftHeading h3{margin:3px 0 2px;color:var(--ny-text,#f4f2ec);font-size:14px;font-weight:650}.ftHeading p{margin:0;color:var(--ny-text-muted,rgba(255,255,255,.58));font-size:10px}
      .ftHistory{min-height:36px;padding:0 10px;border:1px solid rgba(214,184,106,.2);border-radius:9px;background:rgba(214,184,106,.05);color:var(--ny-gold-soft,#efdfb7);font-size:10px;font-weight:650;cursor:pointer}.ftHistoryHint{display:block;margin-top:6px;color:rgba(255,255,255,.43);font-size:9px}
      .ftLoading,.ftEmpty,.ftDetailUnavailable{padding:11px 6px;color:var(--ny-text-muted,rgba(255,255,255,.58));font-size:10px;line-height:1.4}.ftError,.ftNotice{padding:8px 10px;margin:7px 0;border-radius:9px;font-size:10px;line-height:1.4}.ftError{border:1px solid rgba(238,133,133,.3);background:rgba(238,133,133,.07);color:#ffc1c1}.ftError button{margin-left:8px;background:none;border:0;color:inherit;text-decoration:underline}.ftNotice{border:1px solid rgba(125,191,155,.25);background:rgba(125,191,155,.06);color:#a9dfbe}
      .ftDetailOnly{border:0!important;background:transparent!important;padding:0!important;margin:14px 0!important}.ftDetailPage{width:100%;max-width:900px;margin:0 auto;color:var(--ny-text,#f4f2ec)}
      .ftDetailPanel{box-sizing:border-box;width:100%;padding:15px;border:1px solid rgba(214,184,106,.25);border-radius:19px;background:linear-gradient(150deg,#14233a,#0b1528 78%);box-shadow:0 16px 42px rgba(0,0,0,.18)}
      .ftDetailBar{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px;padding-bottom:10px;border-bottom:1px solid rgba(255,255,255,.08)}.ftDetailBar>span{color:#d6b86a;font-size:8px;letter-spacing:.14em;font-weight:800}.ftDetailBar button{min-height:36px;padding:0 10px;border:1px solid rgba(255,255,255,.11);border-radius:10px;background:rgba(255,255,255,.045);color:rgba(255,255,255,.76);font-size:9px;font-weight:650;cursor:pointer}
      .ftDetailUnavailable{padding:15px;border:1px solid rgba(255,255,255,.09);border-radius:16px;background:rgba(255,255,255,.025)}.ftDetailUnavailable button{display:block;min-height:36px;margin-top:10px;padding:0 10px;border:1px solid rgba(214,184,106,.25);border-radius:9px;background:rgba(214,184,106,.07);color:#efdfb7;font-size:9px;cursor:pointer}
      .ftModalHeader{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding-bottom:12px;border-bottom:1px solid rgba(255,255,255,.08)}.ftModalHeader h2{margin:5px 0 4px;font-size:18px;line-height:1.22;font-weight:650}.ftModalHeader p{margin:0;color:rgba(255,255,255,.58);font-size:11px;line-height:1.45}
      .ftSteps{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:12px}.ftStep{min-width:0;padding:12px;border:1px solid rgba(255,255,255,.08);border-radius:14px;background:rgba(255,255,255,.025)}
      .ftStepHeading{display:flex;align-items:center;flex-wrap:wrap;gap:6px}.ftStepHeading>span{color:var(--ny-gold,#d6b86a);font-size:8px;letter-spacing:.13em;font-weight:800}.ftStepHeading strong{font-size:12px;font-weight:650}.ftStepHeading em{margin-left:auto;color:rgba(255,255,255,.44);font-size:8px;font-style:normal}
      .ftPrompt{margin:9px 0;color:rgba(255,255,255,.72);font-size:10px;line-height:1.45}.ftStep blockquote{margin:0 0 10px;padding:8px 9px;border-left:2px solid rgba(214,184,106,.55);background:rgba(214,184,106,.05);color:#e7d8b4;font-size:10px;line-height:1.5}
      .ftFieldLabel{display:block;margin:9px 0 6px;color:rgba(255,255,255,.78);font-size:10px;font-weight:650}.ftFieldLabel span{color:rgba(255,255,255,.45);font-weight:400}
      .ftChoices{display:grid;gap:5px}.ftChoice{display:flex;align-items:center;gap:8px;min-height:33px;padding:5px 7px;border:1px solid rgba(255,255,255,.08);border-radius:8px;background:rgba(0,0,0,.12);color:rgba(255,255,255,.76);font-size:10px;cursor:pointer}
      .ftChoiceSelected{border-color:rgba(214,184,106,.42);background:rgba(214,184,106,.075);color:#efdfb7}.ftChoice input,.ftKnown input{accent-color:#d6b86a}
      .ftKnown{display:flex;align-items:flex-start;gap:7px;margin:9px 0;color:rgba(255,255,255,.57);font-size:9px;line-height:1.35}
      .ftStep textarea{box-sizing:border-box;width:100%;min-height:68px;resize:vertical;padding:9px;border:1px solid rgba(255,255,255,.11);border-radius:9px;background:rgba(0,0,0,.2);color:white;font:inherit;font-size:10px;line-height:1.45}
      .ftPrivateNote,.ftPermissionNote{padding:8px;border-radius:8px;background:rgba(214,184,106,.05);color:rgba(255,255,255,.55);font-size:9px;line-height:1.4}
      .ftPermissionNote{margin-top:10px}.ftClosingWords{margin-top:12px;padding:10px;border-top:1px solid rgba(255,255,255,.07);color:#e4d5b5;font-size:10px;line-height:1.5;font-style:italic}
      .ftStartStep{width:100%;min-height:36px;margin-top:9px;padding:0 10px;border:1px dashed rgba(214,184,106,.35);border-radius:9px;background:rgba(214,184,106,.045);color:#efdfb7;font-size:10px;font-weight:650;text-align:left;cursor:pointer}.ftStartStep:disabled{opacity:.5;cursor:wait}
      .ftOwnClaim{margin-top:8px;color:#a9dfbe;font-size:9px;line-height:1.35}
      .ftStepActions{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-top:11px}.ftPrimary{min-height:39px;padding:0 12px;border:1px solid rgba(214,184,106,.32);border-radius:9px;background:linear-gradient(135deg,rgba(214,184,106,.22),rgba(214,184,106,.08));color:#f2e3bd;font-size:10px;font-weight:700;cursor:pointer}.ftPrimary:disabled{opacity:.45;cursor:not-allowed}
      .ftTextButton{min-height:36px;padding:0 5px;border:0;background:none;color:rgba(255,255,255,.48);font-size:9px;text-decoration:underline;cursor:pointer}
      .ftClaim{margin-top:9px;padding:8px;border-radius:8px;background:rgba(214,184,106,.06);color:#e6d5aa;font-size:9px}.ftClaim button{margin-left:5px;border:0;background:none;color:#f2dfac;text-decoration:underline;font-size:9px;cursor:pointer}
      .ftInterpretation{display:grid;gap:4px;margin-top:9px;padding:8px;border-radius:8px;background:rgba(110,168,138,.06);color:rgba(255,255,255,.64);font-size:9px;line-height:1.4}.ftInterpretation strong{color:#a8d9bd}
      .ftModalFooter{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:12px;padding-top:10px;border-top:1px solid rgba(255,255,255,.08);color:rgba(255,255,255,.43);font-size:9px;line-height:1.4}.ftDone{flex-shrink:0;min-height:38px;padding:0 12px;border:1px solid rgba(255,255,255,.11);border-radius:9px;background:rgba(255,255,255,.05);color:white;font-size:10px;cursor:pointer}
      @media(max-width:600px){.ftOverlay{padding:7px} .ftModal{max-height:96vh;max-height:96dvh;padding:12px;border-radius:15px}.ftModalHeader h2{font-size:16px}.ftSteps{grid-template-columns:1fr}.ftStep{padding:10px}.ftModalFooter{align-items:flex-start;flex-direction:column}.ftDone{width:100%}}

      @media(max-width:600px){
        .ftArrivalToast{left:12px;right:12px;bottom:calc(86px + env(safe-area-inset-bottom));width:auto;padding:10px 11px}
        .ftArrivalToastExpanded{max-height:66vh}.firstTimerQueueCompact{padding:8px}
        .ftStackFront{min-height:70px;padding:9px}.ftStackIcon{flex-basis:29px;width:29px;height:29px}
        .ftDetailPanel{padding:11px;border-radius:15px}.ftDetailBar{align-items:flex-start}.ftDetailBar button{white-space:nowrap}
        .ftSteps{grid-template-columns:1fr}.ftModalFooter{align-items:flex-start;flex-direction:column}
      }
      /* The stack is a separate React component and the compact version is rendered through a portal.
         Keep these uniquely-prefixed selectors global so the stack never loses its surface styles. */
      .ftArrivalToast{color-scheme:dark;isolation:isolate}
      .ftArrivalToastHeader>div>span{font-size:8px}
      .ftArrivalToastHeader strong{font-size:12px;letter-spacing:-.01em}
      .ftStackDeck{height:116px;margin:8px 0 2px}
      .ftStackLayer{height:82px;top:25px;border-radius:19px;background:linear-gradient(145deg,rgba(48,67,92,.82),rgba(17,31,51,.9));border-color:rgba(214,184,106,.2);box-shadow:0 8px 22px rgba(0,0,0,.24)}
      .ftStackLayer-1{top:12px;left:3%;width:94%;opacity:.82}
      .ftStackLayer-2{top:25px;left:6%;width:88%;opacity:.64}
      .ftStackFront{position:absolute;overflow:hidden;isolation:isolate;min-height:86px;padding:13px 14px;border-radius:19px;border-color:rgba(224,198,129,.46);background:radial-gradient(130% 150% at 100% 0%,rgba(214,184,106,.2),transparent 46%),linear-gradient(135deg,#203653 0%,#14243d 55%,#0e1b30 100%);color:#f7f5ef;font-family:inherit;font-size:14px;-webkit-appearance:none;appearance:none}
      .ftStackFront::before{content:"";position:absolute;z-index:-1;top:-52px;right:-30px;width:150px;height:150px;border-radius:50%;background:radial-gradient(circle,rgba(232,212,154,.12),transparent 68%);pointer-events:none}
      .ftStackIcon{flex-basis:36px;width:36px;height:36px;border-radius:12px;background:linear-gradient(145deg,rgba(214,184,106,.2),rgba(214,184,106,.06));font-size:18px}
      .ftStackFrontCopy{gap:4px}
      .ftStackFrontCopy>span{color:#e6cb83;font-size:8px;letter-spacing:.14em}
      .ftStackFrontCopy strong{color:#f7f5ef;font-size:15px;letter-spacing:-.015em;line-height:1.2}
      .ftStackFrontCopy small{color:rgba(247,245,239,.68);font-size:10px;line-height:1.35}
      .ftStackFrontArrow{color:#efdca8;font-size:18px}
      .ftStackMore{right:10px;bottom:1px;padding:5px 9px;border-color:rgba(224,198,129,.38);background:#1b2d47;color:#f5e6bb;font-size:9px}
      .ftStackHint{margin-top:1px;color:rgba(247,245,239,.58);font-size:10px}
      .ftStackHint button,.ftStackCollapse{min-height:34px;padding:0 10px;border:1px solid rgba(224,198,129,.2);border-radius:999px;background:rgba(214,184,106,.07);color:#f0dfb2;font-family:inherit;font-size:10px;font-weight:700;-webkit-appearance:none;appearance:none}
      .ftExpandedList{gap:8px;padding:5px 1px 3px}
      .ftExpandedNotification{min-height:68px;padding:12px 13px;border-color:rgba(214,184,106,.16);border-radius:15px;background:linear-gradient(145deg,rgba(42,61,86,.92),rgba(18,32,52,.96));color:#f7f5ef;font-family:inherit;font-size:13px;-webkit-appearance:none;appearance:none;box-shadow:inset 0 1px 0 rgba(255,255,255,.035)}
      .ftExpandedEyebrow{color:#e6cb83;font-size:8px;letter-spacing:.13em}
      .ftExpandedCopy strong{color:#f7f5ef;font-size:13px;line-height:1.25}
      .ftExpandedCopy small{color:rgba(247,245,239,.62);font-size:10px;line-height:1.35}
      .ftExpandedStatus{font-size:9px}
      .ftStackCollapse{justify-self:end;margin-top:7px}
      .ftStackFront:focus-visible,.ftExpandedNotification:focus-visible,.ftStackHint button:focus-visible,.ftStackCollapse:focus-visible{outline:2px solid #efdca8;outline-offset:3px}
      .ftStackFront:active,.ftExpandedNotification:active{transform:scale(.995)}
      @media(max-width:600px){
        .ftArrivalToast{border-radius:22px;padding:11px 12px 10px}
        .ftStackDeck{height:112px}
        .ftStackFront{min-height:82px;padding:11px 12px}
        .ftStackFrontCopy strong{font-size:14px}
        .ftStackHint{font-size:9px}
        .ftExpandedNotification{min-height:64px;padding:11px 12px}
      }
            @media(prefers-reduced-motion:reduce){.ftArrivalToast{animation:none}.ftStackLayer{transition:none}}
    `}</style>
  </section>;
}
