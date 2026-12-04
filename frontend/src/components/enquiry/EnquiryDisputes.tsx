import { useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { apiIsLive, type CreateDisputeInput, type DisputeCase, type DisputeReason, type Id, type ThreadInteraction } from '../../api'
import { useApi } from '../../data/ApiProvider'
import { useAction } from '../../data/useAction'
import { useApiQuery } from '../../data/useApiQuery'
import { useViewer } from '../../data/useViewer'
import { Button } from '../ui/Button'
import { LoadError, LoadingBlock } from '../ui/QueryState'

const reasons: {value:DisputeReason;label:string}[]=[
  {value:'safety',label:'Safety'}, {value:'harassment',label:'Harassment'}, {value:'lesson_concern',label:'Lesson concern'},
  {value:'miscommunication',label:'Miscommunication'}, {value:'scheduling',label:'Scheduling'}, {value:'other',label:'Other'},
]
const active=(s:string)=>['Open','Awaiting other party','Under admin review'].includes(s)

export function EnquiryDisputes({enquiryId,interactions}:{enquiryId:Id;interactions:ThreadInteraction[]}){
  const api=useApi();const act=useAction();const viewer=useViewer()
  const cases=useApiQuery(a=>a.enquiries.disputes(enquiryId),[enquiryId])
  const [reason,setReason]=useState<DisputeReason>('lesson_concern')
  const [description,setDescription]=useState('')
  const [incidentAt,setIncidentAt]=useState('')
  const [evidenceReference,setEvidenceReference]=useState('')
  const [evidenceLabel,setEvidenceLabel]=useState('')
  const [interactionId,setInteractionId]=useState<Id|''>(interactions[0]?.interaction_id??'')
  const [urgent,setUrgent]=useState(false)
  const [response,setResponse]=useState<Record<string,string>>({})
  const [responseEvidence,setResponseEvidence]=useState<Record<string,{reference:string;label:string}>>({})
  const [appealText,setAppealText]=useState<Record<string,string>>({})
  const [busy,setBusy]=useState(false)
  if(!apiIsLive)return <section aria-label="Disputes" className="mt-4 rounded-xl border border-line bg-white p-4"><h3 className="font-bold">Disputes</h3><p className="text-sm">Dispute management is available when connected to the TutorLink API.</p></section>
  const reload=()=>cases.refetch()
  const go=async(fn:()=>Promise<unknown>,message:string)=>{setBusy(true);const r=await act(fn,message);setBusy(false);if(r.ok)reload();return r.ok}
  if(cases.status==='error')return <section aria-label="Disputes" className="mt-4 rounded-xl border border-line bg-white p-4"><h3 className="font-bold">Disputes</h3>{cases.errorKind==='forbidden'?<p role="alert" className="mt-2 rounded-lg bg-danger/10 p-3 text-sm text-danger">Access denied. Only the parent or tutor involved in this enquiry may view its dispute case.</p>:<LoadError title="We couldn’t load dispute cases" message={cases.error} onRetry={reload}/>}</section>
  if(!cases.data)return <section aria-label="Disputes" className="mt-4 rounded-xl border border-line bg-white p-4"><h3 className="font-bold">Disputes</h3><LoadingBlock rows={2}/></section>
  const rows=cases.data
  const open=rows.some(d=>active(d.status))
  const selected=interactions.find(i=>i.interaction_id===interactionId)
  const incidentValue=selected?.interaction_type==='TRIAL_LESSON'&&selected.trial_scheduled_at?selected.trial_scheduled_at:incidentAt?new Date(incidentAt).toISOString():''
  const create=async()=>{
    if(!description.trim()||!incidentValue)return
    const evidence=evidenceReference.trim()&&evidenceLabel.trim()?[{reference:evidenceReference.trim(),label:evidenceLabel.trim()}]:[]
    const input:CreateDisputeInput={interaction_id:interactionId||null,reason,description:description.trim(),incident_at:incidentValue,is_urgent_safety:urgent,evidence}
    if(await go(()=>api.enquiries.createDispute(enquiryId,input),'Dispute report submitted. The other party has 3 days to respond.')){setDescription('');setIncidentAt('');setEvidenceReference('');setEvidenceLabel('')}
  }
  return <section aria-label="Disputes" className="mt-4 space-y-3 rounded-xl border border-line bg-white p-4">
    <h3 className="flex items-center gap-2 text-sm font-bold"><AlertTriangle className="size-4 text-amber-ink"/>Disputes</h3>
    {rows.length===0&&<p className="text-sm">No dispute reports for this enquiry.</p>}
    {rows.map(d=><CaseRow key={d.dispute_id} row={d} viewerId={viewer.user?.user_id??null} busy={busy} response={response[String(d.dispute_id)]??''} setResponse={v=>setResponse(s=>({...s,[String(d.dispute_id)]:v}))} evidence={responseEvidence[String(d.dispute_id)]??{reference:'',label:''}} setEvidence={v=>setResponseEvidence(s=>({...s,[String(d.dispute_id)]:v}))} appealText={appealText[String(d.dispute_id)]??''} setAppealText={v=>setAppealText(s=>({...s,[String(d.dispute_id)]:v}))} onRespond={()=>{const e=responseEvidence[String(d.dispute_id)];const refs=e?.reference.trim()&&e?.label.trim()?[{reference:e.reference.trim(),label:e.label.trim()}]:[];void go(()=>api.enquiries.respondToDispute(d.dispute_id,response[String(d.dispute_id)]??'',refs),'Your response was submitted.')}} onAppeal={()=>void go(()=>api.enquiries.appealDispute(d.dispute_id,appealText[String(d.dispute_id)]??''),'Appeal submitted. It is pending review by a different active admin.')} onWithdraw={()=>void go(()=>api.enquiries.withdrawDispute(d.dispute_id),d.is_urgent_safety?'Withdrawal recorded; this urgent safety case remains open for admin review.':'Dispute withdrawn.')}/>)}
    {!open&&<div className="grid gap-2 border-t border-line pt-3">
      <h4 className="font-semibold">Report a disagreement or problem</h4>
      <p className="text-xs">Standard reports must be made within 7 days of the incident. Urgent safety reports can be made at any time. Evidence is optional.</p>
      {interactions.length>0&&<label className="grid gap-1 text-xs font-semibold">Related lesson (optional)<select className="input" value={interactionId} onChange={e=>setInteractionId(e.target.value as Id|'')}><option value="">Enquiry only</option>{interactions.map(i=><option key={i.interaction_id} value={i.interaction_id}>{i.interaction_type==='TRIAL_LESSON'?'Trial lesson':'Ongoing tuition'} · {i.interaction_status}</option>)}</select></label>}
      <label className="grid gap-1 text-xs font-semibold">Reason<select className="input" value={reason} onChange={e=>setReason(e.target.value as DisputeReason)}>{reasons.map(r=><option key={r.value} value={r.value}>{r.label}</option>)}</select></label>
      <label className="grid gap-1 text-xs font-semibold">Incident description<textarea className="input min-h-24" maxLength={5000} value={description} onChange={e=>setDescription(e.target.value)} placeholder="Describe what happened"/></label>
      <div className="grid gap-2 sm:grid-cols-2"><label className="grid gap-1 text-xs font-semibold">Evidence reference (optional)<input className="input" maxLength={2048} value={evidenceReference} onChange={e=>setEvidenceReference(e.target.value)} placeholder="Existing document or record reference"/></label><label className="grid gap-1 text-xs font-semibold">Evidence label<input className="input" maxLength={200} value={evidenceLabel} onChange={e=>setEvidenceLabel(e.target.value)} placeholder="What this reference is"/></label></div>
      {Boolean(evidenceReference.trim())!==Boolean(evidenceLabel.trim())&&<p role="alert" className="text-xs text-danger">Enter both the evidence reference and its label, or leave both blank.</p>}
      {!(selected?.interaction_type==='TRIAL_LESSON'&&selected.trial_scheduled_at)&&<label className="grid gap-1 text-xs font-semibold">Incident date and time<input type="datetime-local" className="input" value={incidentAt} onChange={e=>setIncidentAt(e.target.value)}/></label>}
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={urgent} onChange={e=>setUrgent(e.target.checked)}/>This is an urgent safety report</label>
      <Button size="sm" disabled={busy||!description.trim()||!incidentValue||Boolean(evidenceReference.trim())!==Boolean(evidenceLabel.trim())} loading={busy} onClick={()=>void create()}>Submit dispute</Button>
    </div>}
  </section>
}

function CaseRow({row,viewerId,busy,response,setResponse,evidence,setEvidence,appealText,setAppealText,onRespond,onAppeal,onWithdraw}:{row:DisputeCase;viewerId:Id|null;busy:boolean;response:string;setResponse:(s:string)=>void;evidence:{reference:string;label:string};setEvidence:(v:{reference:string;label:string})=>void;appealText:string;setAppealText:(s:string)=>void;onRespond:()=>void;onAppeal:()=>void;onWithdraw:()=>void}){
  const responder=viewerId!==row.reporter_user_id
  const canRespond=responder&&['Open','Awaiting other party','Under admin review'].includes(row.status)&&Date.now()<=Date.parse(row.response_deadline)&&row.responses.length===0
  const canAppeal=['Resolved','Closed'].includes(row.status)&&!row.appeal&&row.decisions.some(d=>d.appeal_id===null)&&Date.now()<=Date.parse(row.decisions.find(d=>d.appeal_id===null)!.decided_at)+7*86400000
  const canWithdraw=viewerId===row.reporter_user_id&&['Open','Awaiting other party','Under admin review'].includes(row.status)&&!row.withdrawn_at
  return <article className="rounded-lg bg-ivory p-3"><p className="font-semibold">{row.reason.replaceAll('_',' ')} · {row.status}</p><p className="mt-1 text-xs">Reported {new Date(row.created_at).toLocaleString()} · response deadline {new Date(row.response_deadline).toLocaleString()}{row.is_urgent_safety?' · urgent safety':''}</p><p className="mt-2 whitespace-pre-wrap text-sm">{row.description}</p>
    {row.responses.map(r=><div key={r.created_at} className="mt-2 rounded-lg bg-white p-3"><p className="text-xs">Response from {r.responder_name}</p><p className="whitespace-pre-wrap text-sm">{r.response_text}</p></div>)}
    {row.evidence.length>0&&<ul className="mt-2 list-inside list-disc text-xs">{row.evidence.map(e=><li key={e.dispute_evidence_id}>{e.label}: <span className="break-all font-mono">{e.reference}</span></li>)}</ul>}
    {row.decisions.map(d=><div key={d.dispute_decision_id} className="mt-2 rounded-lg bg-sage/20 p-3 text-sm"><b>{d.outcome.replaceAll('_',' ')}</b><p>{d.reason}</p><p className="text-xs">Admin decision · {new Date(d.decided_at).toLocaleDateString()}</p></div>)}
    {canRespond&&<div className="mt-2 grid gap-2"><label className="grid gap-1 text-xs font-semibold">Your response<textarea className="input min-h-20" maxLength={5000} value={response} onChange={e=>setResponse(e.target.value)}/></label><div className="grid gap-2 sm:grid-cols-2"><label className="grid gap-1 text-xs font-semibold">Evidence reference (optional)<input className="input" maxLength={2048} value={evidence.reference} onChange={e=>setEvidence({...evidence,reference:e.target.value})}/></label><label className="grid gap-1 text-xs font-semibold">Evidence label<input className="input" maxLength={200} value={evidence.label} onChange={e=>setEvidence({...evidence,label:e.target.value})}/></label></div>{Boolean(evidence.reference.trim())!==Boolean(evidence.label.trim())&&<p role="alert" className="text-xs text-danger">Enter both the evidence reference and its label, or leave both blank.</p>}<Button size="sm" disabled={busy||!response.trim()||Boolean(evidence.reference.trim())!==Boolean(evidence.label.trim())} loading={busy} onClick={onRespond}>Submit response</Button></div>}
    {canAppeal&&<div className="mt-2 grid gap-2"><label className="grid gap-1 text-xs font-semibold">Appeal reason (within 7 days)<textarea className="input min-h-20" maxLength={5000} value={appealText} onChange={e=>setAppealText(e.target.value)}/></label><Button size="sm" variant="secondary" disabled={busy||!appealText.trim()} loading={busy} onClick={onAppeal}>Submit one appeal</Button></div>}
    {canWithdraw&&<Button size="sm" variant="ghost" className="mt-2" disabled={busy} onClick={onWithdraw}>Withdraw report</Button>}
  </article>
}
