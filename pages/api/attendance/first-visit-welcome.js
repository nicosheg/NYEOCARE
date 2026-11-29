// pages/api/attendance/first-visit-welcome.js
import { withOrg } from '../../../lib/apiHelpers';

export default withOrg(async function handler(req,res){
  if(req.method!=='POST'){
    res.setHeader('Allow','POST');
    return res.status(405).json({success:false,error:'Method not allowed.'});
  }
  return res.status(410).json({
    success:false,
    code:'FIRST_TIMER_FLOW_REPLACED',
    error:'The old in-attendance welcome button has been retired. First-timer guidance is now available in ARIA Today after attendance is saved.'
  });
});
