// components/FirstTimerAttentionQueue.js
import { useCallback, useEffect, useRef, useState } from 'react';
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

export default function FirstTimerAttentionQueue({compact=false}) {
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
  const [arrivalNotice,setArrivalNotice]=useState(null);
  const pendingRequestIds=useRef({});
  const knownJourneyIds=useRef(null);
  const knownOperatorId=useRef(null);
  const notifiedJourneyIds=useRef({});

  const load=useCallback(async(silent=false)=>{
    if(!silent)setLoading(true);
    try{
      const auth=await getClientSession();
      if(!auth?.access_token)throw new Error('Sign in again to view first-timer attention.');
      const response=await fetch('/api/aria/first-timer'+(showHistory?'?status=all':''),{
        headers:{Authorization:'Bearer '+auth.access_token},
        cache:'no-store'
      });
      const body=await response.json().catch(()=>({}));
      if(!response.ok||body.success!==true)throw new Error(body.error||'First-timer attention could not be loaded.');
      const next=Array.isArray(body.items)?body.items:[];
      const nextIds=new Set(next.map(item=>String(item.id)));
      const previousIds=knownJourneyIds.current;
      const operatorId=String(body.operator?.id||'unknown');
      const operatorChanged=knownOperatorId.current!==operatorId;
      const activeNext=next.filter(item=>item.status==='waiting'||item.status==='in_progress');
      const candidates=previousIds===null||operatorChanged
        ? activeNext.filter(item=>{
            const createdAt=Date.parse(item.created_at||'');
            return Number.isFinite(createdAt)&&createdAt<=Date.now()&&Date.now()-createdAt<=24*60*60*1000;
          })
        : activeNext.filter(item=>!previousIds.has(String(item.id)));
      knownJourneyIds.current=nextIds;
      knownOperatorId.current=operatorId;
      const storageKey='nyeocare:first-timer-arrivals:'+operatorId;
      const seen=new Set(notifiedJourneyIds.current[operatorId]||[]);
      try{
        const stored=typeof window!=='undefined'?JSON.parse(window.localStorage.getItem(storageKey)||'[]'):[];
        if(Array.isArray(stored))stored.forEach(id=>seen.add(String(id)));
      }catch{}
      const unseen=candidates.filter(item=>!seen.has(String(item.id)));
      if(unseen.length){
        const newest=unseen.slice().sort((a,b)=>Date.parse(b.created_at||'')-Date.parse(a.created_at||''));
        setArrivalNotice(current=>current
          ? {...current,count:current.count+unseen.length}
          : {item:newest[0],count:unseen.length});
        unseen.forEach(item=>seen.add(String(item.id)));
        notifiedJourneyIds.current[operatorId]=seen;
        try{
          if(typeof window!=='undefined')window.localStorage.setItem(storageKey,JSON.stringify(Array.from(seen).slice(-120)));
        }catch{}
      }
      setItems(next);setOperator(body.operator||null);setError('');
      setSelected(current=>current?next.find(item=>String(item.id)===String(current.id))||null:null);
    }catch(e){if(!silent)setError(e.message||'First-timer attention could not be loaded.')}
    finally{if(!silent)setLoading(false)}
  },[showHistory]);

  useEffect(()=>{load();const timer=setInterval(()=>load(true),15000);return()=>clearInterval(timer)},[load]);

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

  const openItem=async(item)=>{
    setArrivalNotice(null);
    setSelected(item);
    setIntent(item.step1?.visit_intention||'');
    setNote(item.note||'');
    setPreference(item.step2?.contact_preference||'');
    setNotice('');setError('');
    // Opening a visitor is read-only. Operators claim only the individual step they intend to handle.
    await load(true);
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
    setSelected(null);setNotice('');setError('');
    if(current)void releaseClaims(current);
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

  if(items.length===0&&!loading&&!error&&!showHistory&&!selected)return null;
  const activeItems=items.filter(item=>item.status==='waiting'||item.status==='in_progress');
  const visibleItems=expanded||showHistory?items:activeItems.slice(0,3);
  const openCount=activeItems.filter(item=>item.status==='waiting').length;
  const inProgressCount=activeItems.filter(item=>item.status==='in_progress').length;

  return <section className={compact?'firstTimerQueue firstTimerQueueCompact':'firstTimerQueue'} aria-label="First-timer attention">
    {arrivalNotice&&<ModalPortal><aside className="ftArrivalToast" role="status" aria-live="polite">
      <div className="ftArrivalIcon" aria-hidden="true">✦</div>
      <div className="ftArrivalCopy">
        <span>ARIA · NEW WELCOME</span>
        <strong>{arrivalNotice.item.person_name} is ready for a warm welcome</strong>
        <p>A first recorded visit is confirmed. This is shared with your team—any available operator can help.</p>
        {arrivalNotice.count>1&&<small>+ {arrivalNotice.count-1} more new visitor{arrivalNotice.count===2?'':'s'} in the queue</small>}
      </div>
      <div className="ftArrivalActions">
        <button type="button" onClick={()=>openItem(arrivalNotice.item)}>Open welcome</button>
        <button type="button" className="ftArrivalLater" onClick={()=>setArrivalNotice(null)}>Later</button>
      </div>
    </aside></ModalPortal>}
    <header className="ftHeader">
      <div className="ftHeading">
        <span className="ftEyebrow">ARIA · SHARED ATTENTION</span>
        <h3>First-timer care</h3>
        <p>{activeItems.length?openCount+' waiting · '+inProgressCount+' in progress':'No first-timer interactions waiting.'}</p>
      </div>
      <button type="button" className="ftHistory" onClick={()=>setShowHistory(value=>!value)}>{showHistory?'Open queue':'History'}</button>
    </header>

    {error&&!selected&&<div className="ftError" role="alert">{error}<button type="button" onClick={()=>load()}>Retry</button></div>}
    {!error&&loading&&items.length===0&&<div className="ftLoading">Checking for first-time visitors…</div>}
    {!loading&&!error&&visibleItems.length===0&&<div className="ftEmpty">{showHistory?'No first-timer history yet.':'New first-timer interactions will appear here after attendance is saved.'}</div>}

    {visibleItems.length>0&&<div className="ftList">
      {visibleItems.map(item=><article className="ftCard" key={item.id}>
        <div className="ftCardMain">
          <div className="ftCardTop"><strong>{item.person_name}</strong><span className={'ftStatus ftStatus-'+item.status}>{statusLabel(item.status)}</span></div>
          <p>First visit recorded · {item.session_name}</p>
          <small>{item.suggested_operator_name?'Suggested attention: '+item.suggested_operator_name+' · ':'Shared with authorised operators · '}{item.step1?.status==='completed'?'Step 1 saved':item.step1?.status==='dismissed'?'Step 1 dismissed':'Step 1 waiting'} · {item.step2?.status==='completed'?'Step 2 saved':item.step2?.status==='dismissed'?'Step 2 dismissed':'Step 2 waiting'}</small>
        </div>
        <button type="button" className="ftOpen" onClick={()=>openItem(item)}>{item.status==='completed'||item.status==='dismissed'?'View history':item.status==='in_progress'?'Continue':'Open welcome'}</button>
      </article>)}
    </div>}

    {!showHistory&&activeItems.length>3&&<button className="ftShowMore" type="button" onClick={()=>setExpanded(value=>!value)}>{expanded?'Show fewer':'See all '+activeItems.length+' visitors'}</button>}
    {showHistory&&items.length>0&&<small className="ftHistoryHint">Completed and dismissed interactions remain distinguishable in this history.</small>}

    {selected&&<ModalPortal><div className="ftOverlay" role="presentation" onMouseDown={event=>{if(event.target===event.currentTarget)closeItem()}}>
      <section className="ftModal" role="dialog" aria-modal="true" aria-labelledby="ftTitle">
        <header className="ftModalHeader">
          <div><span className="ftEyebrow">ARIA · FIRST-TIMER CARE</span><h2 id="ftTitle">First recorded visit for {selected.person_name}</h2><p>Let's help make this visit meaningful. This is the first recorded attendance in NYEOCARE, not proof of their first-ever visit.</p></div>
          <button type="button" className="ftClose" onClick={closeItem} aria-label="Close welcome guidance">×</button>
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

        <footer className="ftModalFooter">
          <span>Both steps save independently. No follow-up is created or sent automatically.</span>
          <button type="button" className="ftDone" onClick={closeItem}>Close conversation</button>
        </footer>
      </section>
    </div></ModalPortal>}

    <style jsx>{`
      .ftArrivalToast{position:fixed;z-index:13050;top:max(12px,env(safe-area-inset-top));right:14px;box-sizing:border-box;width:min(390px,calc(100vw - 28px));display:grid;grid-template-columns:34px minmax(0,1fr);gap:10px;padding:14px;border:1px solid rgba(214,184,106,.38);border-radius:17px;background:linear-gradient(145deg,#172541,#0d172b 78%);color:#f4f2ec;box-shadow:0 20px 65px rgba(0,0,0,.42);animation:ftArrivalIn .22s ease-out}
      @keyframes ftArrivalIn{from{opacity:0;transform:translateY(-8px) scale(.985)}to{opacity:1;transform:translateY(0) scale(1)}}
      .ftArrivalIcon{width:32px;height:32px;display:grid;place-items:center;border:1px solid rgba(214,184,106,.28);border-radius:11px;background:rgba(214,184,106,.10);color:#efdfb7;font-size:18px}
      .ftArrivalCopy{min-width:0;display:grid;gap:4px}.ftArrivalCopy>span{color:#d6b86a;font-size:8px;letter-spacing:.16em;font-weight:800}.ftArrivalCopy strong{font-size:12px;line-height:1.35;font-weight:700}.ftArrivalCopy p{margin:0;color:rgba(255,255,255,.66);font-size:10px;line-height:1.45}.ftArrivalCopy small{color:#efdfb7;font-size:9px}
      .ftArrivalActions{grid-column:2;display:flex;align-items:center;gap:8px;margin-top:2px}.ftArrivalActions button{min-height:36px;padding:0 12px;border:1px solid rgba(214,184,106,.35);border-radius:9px;background:rgba(214,184,106,.14);color:#f1e2bf;font-size:10px;font-weight:700;cursor:pointer}.ftArrivalActions .ftArrivalLater{border-color:rgba(255,255,255,.12);background:rgba(255,255,255,.04);color:rgba(255,255,255,.7)}
      .ftArrivalActions button:focus-visible{outline:2px solid rgba(214,184,106,.72);outline-offset:2px}
      @media(max-width:600px){.ftArrivalToast{left:10px;right:10px;top:max(10px,env(safe-area-inset-top));width:auto;grid-template-columns:30px minmax(0,1fr);padding:12px}.ftArrivalIcon{width:29px;height:29px}}
      @media(prefers-reduced-motion:reduce){.ftArrivalToast{animation:none}}
      .firstTimerQueue{width:100%;margin:0 0 9px;padding:10px 11px;border:1px solid rgba(214,184,106,.18);border-radius:16px;background:linear-gradient(145deg,rgba(214,184,106,.055),rgba(255,255,255,.012));box-sizing:border-box}
      .firstTimerQueueCompact{margin:0 0 8px;padding:9px}
      .ftHeader{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:7px}
      .ftHeading{min-width:0}.ftEyebrow{display:block;color:var(--ny-gold,#d6b86a);font-size:8px;letter-spacing:.17em;font-weight:750}
      .ftHeading h3{margin:3px 0 2px;color:var(--ny-text,#f4f2ec);font-size:14px;font-weight:650}
      .ftHeading p{margin:0;color:var(--ny-text-muted,rgba(255,255,255,.58));font-size:10px}
      .ftHistory,.ftShowMore{min-height:36px;padding:0 10px;border:1px solid rgba(214,184,106,.2);border-radius:9px;background:rgba(214,184,106,.05);color:var(--ny-gold-soft,#efdfb7);font-size:10px;font-weight:650;cursor:pointer}
      .ftList{display:grid;gap:6px}.ftCard{display:flex;align-items:center;justify-content:space-between;gap:9px;min-width:0;padding:8px 9px;border:1px solid rgba(255,255,255,.07);border-radius:12px;background:rgba(0,0,0,.12)}
      .ftCardMain{min-width:0;flex:1}.ftCardTop{display:flex;align-items:center;gap:7px;min-width:0}.ftCardTop strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--ny-text,#f4f2ec);font-size:11px;font-weight:650}
      .ftStatus{flex-shrink:0;padding:2px 6px;border-radius:99px;background:rgba(255,255,255,.06);color:rgba(255,255,255,.58);font-size:8px;font-style:normal}
      .ftStatus-in_progress{color:#e9d49a;background:rgba(214,184,106,.10)}.ftStatus-completed{color:#8fcea9}.ftStatus-dismissed{color:rgba(255,255,255,.48)}
      .ftCard p{margin:3px 0;color:var(--ny-text-muted,rgba(255,255,255,.58));font-size:9px}.ftCard small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:rgba(255,255,255,.42);font-size:8px}
      .ftOpen{flex-shrink:0;min-height:36px;padding:0 10px;border:1px solid rgba(214,184,106,.25);border-radius:9px;background:rgba(214,184,106,.08);color:var(--ny-gold-soft,#efdfb7);font-size:9px;font-weight:650;cursor:pointer}
      .ftShowMore{width:100%;margin-top:6px}.ftHistoryHint{display:block;margin-top:6px;color:rgba(255,255,255,.43);font-size:9px}
      .ftLoading,.ftEmpty{padding:11px 6px;color:var(--ny-text-muted,rgba(255,255,255,.58));font-size:10px;line-height:1.4}.ftError,.ftNotice{padding:8px 10px;margin:7px 0;border-radius:9px;font-size:10px;line-height:1.4}
      .ftError{border:1px solid rgba(238,133,133,.3);background:rgba(238,133,133,.07);color:#ffc1c1}.ftError button{margin-left:8px;background:none;border:0;color:inherit;text-decoration:underline}
      .ftNotice{border:1px solid rgba(125,191,155,.25);background:rgba(125,191,155,.06);color:#a9dfbe}
      .ftOverlay{position:fixed;inset:0;z-index:12000;display:flex;align-items:center;justify-content:center;padding:12px;background:rgba(1,5,13,.78);backdrop-filter:blur(10px)}
       .ftModal{box-sizing:border-box;width:min(760px,100%);max-height:94vh;max-height:94dvh;overflow:auto;padding:17px;border:1px solid rgba(214,184,106,.23);border-radius:19px;background:#0d172b;color:var(--ny-text,#f4f2ec);box-shadow:0 24px 80px rgba(0,0,0,.45)}
      .ftModalHeader{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding-bottom:12px;border-bottom:1px solid rgba(255,255,255,.08)}
      .ftModalHeader h2{margin:5px 0 4px;font-size:18px;line-height:1.22;font-weight:650}.ftModalHeader p{margin:0;color:rgba(255,255,255,.58);font-size:11px;line-height:1.45}
      .ftClose{flex-shrink:0;width:34px;height:34px;border:1px solid rgba(255,255,255,.12);border-radius:50%;background:rgba(255,255,255,.05);color:white;font-size:22px;cursor:pointer}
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
    `}</style>
  </section>;
}
