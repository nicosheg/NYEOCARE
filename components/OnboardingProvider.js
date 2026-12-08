// components/OnboardingProvider.js
import{createContext,useContext,useEffect,useState,useCallback,useRef}from'react';
import{getClientSession}from'../lib/clientSession';import{supabase}from'../lib/supabaseClient';

const OnboardingContext=createContext(null);
const INITIAL_STATE={loaded:false,enabled:false,experienced:{},ariaInstructions:''};
const CACHE_TTL=300000;
const PERSISTED_CACHE_TTL=900000;
const STORAGE_PREFIX='nyeocare:onboarding-cache:v1:';
const cache=new Map();
const inflight=new Map();
const readPersisted=key=>{
 try{
  const raw=localStorage.getItem(STORAGE_PREFIX+encodeURIComponent(key));
  if(!raw||raw.length>12000)return null;
  const saved=JSON.parse(raw);
  if(saved?.state?.loaded!==true||!Number(saved.at)||Date.now()-Number(saved.at)>PERSISTED_CACHE_TTL)return null;
  return{state:saved.state,at:Number(saved.at)};
 }catch{return null}
};
const writePersisted=(key,value)=>{
 try{localStorage.setItem(STORAGE_PREFIX+encodeURIComponent(key),JSON.stringify(value))}catch{}
};
const clearPersisted=key=>{
 try{if(key)localStorage.removeItem(STORAGE_PREFIX+encodeURIComponent(key))}catch{}
};

export function OnboardingProvider({children}){
 const[state,setState]=useState(INITIAL_STATE),mounted=useRef(true),lastUserId=useRef('');
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[]);
 const reset=useCallback(()=>{if(mounted.current)setState({...INITIAL_STATE,loaded:true})},[]);
 const load=useCallback(async(sessionOverride=null)=>{
  try{
   const session=sessionOverride||await getClientSession();
   if(!session){reset();return}
   const key=String(session.user?.id||'');
   if(!key){reset();return}
   lastUserId.current=key;
   const cached=cache.get(key);
   if(cached&&Date.now()-cached.at<CACHE_TTL){if(mounted.current)setState(cached.state);return}
   const persisted=cached||readPersisted(key);
   if(persisted){
    cache.set(key,persisted);
    if(mounted.current)setState(persisted.state);
    if(Date.now()-persisted.at<CACHE_TTL)return;
   }
   if(inflight.has(key)){await inflight.get(key);return}
   const task=(async()=>{
    const response=await fetch('/api/onboarding',{headers:{Authorization:'Bearer '+session.access_token},cache:'no-store'});
    if(!response.ok)throw new Error('Onboarding request failed: '+response.status);
    const data=await response.json();
    const next={loaded:true,enabled:data.onboarding?.enabled===true,experienced:data.onboarding?.experienced||{},ariaInstructions:data.ariaInstructions||''};
    const saved={state:next,at:Date.now()};cache.set(key,saved);writePersisted(key,saved);if(mounted.current)setState(next);
   })();
   inflight.set(key,task);
   try{await task}finally{inflight.delete(key)}
  }catch(error){console.error('[ONBOARDING] Load error:',error);if(mounted.current)setState(prev=>({...prev,loaded:true}))}
 },[reset]);
 useEffect(()=>{
  let active=true;
  load();
  const handleMembershipChanged=async()=>{
   try{
    const session=await getClientSession();
    if(!active||!session)return;
    const key=String(session.user?.id||'');
    if(!key)return;
    const pending=inflight.get(key);
    if(pending){try{await pending}catch{}}
    if(!active)return;
    inflight.delete(key);
    cache.delete(key);
    clearPersisted(key);
    await load(session);
   }catch(error){
    if(active)console.warn('[ONBOARDING] Membership refresh failed:',error?.message||error);
   }
  };
  window.addEventListener('nyeocare:organization-membership-changed',handleMembershipChanged);
  const{data:{subscription}}=supabase.auth.onAuthStateChange((event,session)=>{
   if(!active)return;
   if(event==='SIGNED_OUT'){clearPersisted(lastUserId.current);if(lastUserId.current)cache.delete(lastUserId.current);lastUserId.current='';reset();return}
   if(event==='SIGNED_IN'||event==='USER_UPDATED')load(session);
  });
  return()=>{
   active=false;
   window.removeEventListener('nyeocare:organization-membership-changed',handleMembershipChanged);
   subscription.unsubscribe();
  };
 },[load,reset]);
 const completeExperience=useCallback(async experience=>{if(!experience)return false;setState(prev=>{const experienced={...prev.experienced,[experience]:true};const next={...prev,experienced};if(mounted.current){try{const sessionPromise=getClientSession();sessionPromise.then(session=>{if(!session)return;fetch('/api/onboarding',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+session.access_token},body:JSON.stringify({action:'experience_completed',experience})}).then(r=>r.ok?r.json():null).then(data=>{if(data?.onboarding?.experienced){(()=>{const saved={state:{...next,experienced:data.onboarding.experienced},at:Date.now()};cache.set(String(session.user.id),saved);writePersisted(String(session.user.id),saved)})()}}).catch(()=>{})}).catch(()=>{})}catch{}}return next});return true},[]);
 const isExperienced=useCallback(experience=>state.experienced?.[experience]===true,[state.experienced]);
 return <OnboardingContext.Provider value={{...state,isExperienced,completeExperience,reload:load}}>{children}</OnboardingContext.Provider>;
}
export function useOnboarding(){return useContext(OnboardingContext);}
