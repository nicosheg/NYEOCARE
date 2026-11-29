// pages/api/aria/first-timer.js
import { withOrg } from '../../../lib/apiHelpers';
import { isOrganizationOperator } from '../../../lib/attendance/access';
import {
  listFirstTimerJourneys,
  claimFirstTimerStep,
  releaseFirstTimerStep,
  saveFirstTimerStep
} from '../../../lib/aria/firstTimerService';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{3,4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default withOrg(async function handler(req,res){
  res.setHeader('Cache-Control','private, no-store, max-age=0');
  if(!isOrganizationOperator(req.user?.role)){
    return res.status(403).json({success:false,error:'Authorised organization operator access is required.'});
  }

  if(req.method==='GET'){
    try{
      const result=await listFirstTimerJourneys({
        organizationId:req.org.id,
        actorId:req.user.id,
        actorRole:req.user.role,
        status:String(req.query.status||'open'),
        limit:req.query.limit
      });
      return res.status(200).json({
        success:true,
        items:result.items,
        total_open:result.total_open,
        operator:{id:String(req.user.id),name:req.user.name||'Operator',role:req.user.role}
      });
    }catch(error){
      console.error('[FIRST TIMER] list failed:',error?.message||error);
      return res.status(500).json({success:false,error:'First-timer attention could not be loaded.'});
    }
  }

  if(req.method==='POST'){
    const body=req.body&&typeof req.body==='object'&&!Array.isArray(req.body)?req.body:{};
    const action=String(body.action||'').trim().toLowerCase();
    const journeyId=String(body.journey_id||'').trim();
    const step=String(body.step||'').trim().toLowerCase();
    try{
      let result;
      if(action==='claim'){
        result=await claimFirstTimerStep({
          organizationId:req.org.id,
          journeyId,
          step,
          actorId:req.user.id,
          actorRole:req.user.role,
          takeOver:body.take_over===true
        });
      }else if(action==='release'){
        result=await releaseFirstTimerStep({
          organizationId:req.org.id,
          journeyId,
          step,
          actorId:req.user.id
        });
      }else if(action==='save_step'){
        result=await saveFirstTimerStep({
          organizationId:req.org.id,
          journeyId,
          step,
          status:body.status||'completed',
          actorId:req.user.id,
          actorRole:req.user.role,
          requestId:body.request_id,
          visitIntention:body.visit_intention||null,
          note:body.note||'',
          clearNote:body.clear_note===true,
          contactPreference:body.contact_preference||null,
          alreadyKnown:body.already_known===true
        });
      }else{
        return res.status(400).json({success:false,error:'Choose a supported first-timer action.'});
      }
      return res.status(200).json({success:true,...result});
    }catch(error){
      const status=Number(error?.status)||500;
      if(status>=500)console.error('[FIRST TIMER] write failed:',error?.message||error);
      return res.status(status).json({
        success:false,
        error:status>=500?'The first-timer change could not be saved safely.':error.message,
        code:error?.code||null,
        claim_owner:error?.claim_owner||null
      });
    }
  }

  res.setHeader('Allow','GET, POST');
  return res.status(405).json({success:false,error:'Method not allowed.'});
});
