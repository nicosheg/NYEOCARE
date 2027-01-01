// pages/api/attendance/absentee-contacts.js
import pool from '../../../lib/db';
import { withAdmin } from '../../../lib/apiHelpers';
import { normalizePhoneList } from '../../../lib/phoneUtils';

const UUID_RE=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const GROUPS=Object.freeze({men:'Men',women:'Women',youth:'Youth'});

export default withAdmin(async function handler(req,res){
  if(req.method!=='POST'){
    res.setHeader('Allow','POST');
    return res.status(405).json({success:false,error:'Method not allowed.'});
  }

  res.setHeader('Cache-Control','private, no-store, max-age=0');
  const sessionId=String(req.body?.session_id||'').trim();
  const groupKey=String(req.body?.group||'').trim().toLowerCase();
  if(!UUID_RE.test(sessionId))return res.status(400).json({success:false,error:'Choose a valid saved attendance session.'});
  if(!Object.prototype.hasOwnProperty.call(GROUPS,groupKey))return res.status(400).json({success:false,error:'Choose Men, Women or Youth.'});

  const adminName=String(req.user?.name||'').trim();
  if(!adminName)return res.status(409).json({success:false,error:'Add your name to your NYEOCARE admin profile before preparing a contact list.'});

  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    const session=(await client.query(
      `SELECT s.id,s.name,s.started_at,COALESCE(NULLIF(o.settings->>'timezone',''),'Africa/Lagos') AS organization_timezone
       FROM sessions s
       JOIN organizations o ON o.id=s.organization_id
       WHERE s.id=$1 AND s.organization_id=$2 AND s.status='closed'
       LIMIT 1
       FOR SHARE OF s`,
      [sessionId,req.org.id]
    )).rows[0];
    if(!session){
      await client.query('ROLLBACK');
      return res.status(404).json({success:false,error:'That saved attendance session was not found in this organization.'});
    }

    const rows=(await client.query(
      `SELECT p.id,
              COALESCE(NULLIF(BTRIM(p.display_name),''),NULLIF(BTRIM(CONCAT_WS(' ',p.first_name,p.last_name)),''),'Person') AS person_name,
              p.phone,p.phone_numbers
       FROM attendance_records ar
       JOIN people p ON p.id=ar.people_id AND p.organization_id=ar.organization_id
       WHERE ar.organization_id=$1
         AND ar.session_id=$2
         AND ar.present=false
         AND COALESCE(NULLIF(lower(BTRIM(p.attendance_group)),''),'unassigned')=$3
       ORDER BY lower(COALESCE(NULLIF(BTRIM(p.display_name),''),CONCAT_WS(' ',p.first_name,p.last_name),'Person')),p.id`,
      [req.org.id,sessionId,groupKey]
    )).rows;

    const contacts=rows.map(row=>({
      person_id:row.id,
      person_name:row.person_name,
      phone_numbers:normalizePhoneList(row,{limit:4})
    }));
    const withPhone=contacts.filter(contact=>contact.phone_numbers.length>0).length;
    const preparedAt=new Date().toISOString();

    await client.query(
      `INSERT INTO aria_activity_log
       (organization_id,actor_id,actor_role,route,method,action_kind,status_code,success,entity_type,entity_id,metadata)
       VALUES($1,$2,$3,'/api/attendance/absentee-contacts','POST','absentee_contact_list_prepared',200,true,'attendance_session',$4,$5::jsonb)`,
      [req.org.id,req.user.id,req.user.role,sessionId,JSON.stringify({
        group_key:groupKey,
        group_label:GROUPS[groupKey],
        absentee_count:contacts.length,
        contacts_with_phone:withPhone,
        contacts_without_phone:contacts.length-withPhone,
        admin_name:adminName,
        source:'saved_attendance_register'
      })]
    );

    await client.query('COMMIT');
    return res.status(200).json({
      success:true,
      session:{
        id:session.id,
        name:session.name,
        started_at:session.started_at,
        organization_timezone:session.organization_timezone
      },
      group:groupKey,
      group_label:GROUPS[groupKey],
      admin_name:adminName,
      admin_role:req.user.role,
      prepared_at:preparedAt,
      contacts
    });
  }catch(error){
    await client.query('ROLLBACK').catch(()=>{});
    if(error?.status)return res.status(error.status).json({success:false,error:error.message});
    console.error('[ATTENDANCE_ABSENTEE_CONTACTS] Preparation failed:',error?.message||error);
    return res.status(500).json({success:false,error:'Could not safely prepare this absentee contact list.'});
  }finally{
    client.release();
  }
});
