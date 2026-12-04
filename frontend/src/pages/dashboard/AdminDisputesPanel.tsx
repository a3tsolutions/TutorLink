import { useState } from 'react'
import { AlertTriangle, ShieldAlert } from 'lucide-react'
import type { CreateDisputeInput, DisputeCase, DisputeCaseStatus, DisputeOutcome, DisputeReason, Id } from '../../api'
import { apiIsLive, PAGE_SIZE_MAX } from '../../api'
import { useApi } from '../../data/ApiProvider'
import { useAction } from '../../data/useAction'
import { usePagedQuery } from '../../data/usePagedQuery'
import { Button } from '../../components/ui/Button'
import { EmptyState, StatusPill } from '../../components/ui/misc'
import { LoadError, LoadingBlock } from '../../components/ui/QueryState'

const STATUSES: DisputeCaseStatus[] = ['Open','Awaiting other party','Under admin review','Resolved','Closed','Withdrawn']
const OUTCOMES: {value:DisputeOutcome;label:string}[] = [
  {value:'resolved_no_violation',label:'Resolved — no violation found'},
  {value:'resolved_warning_issued',label:'Resolved — warning issued'},
  {value:'resolved_account_action_taken',label:'Resolved — account action taken'},
  {value:'closed_insufficient_information',label:'Closed — insufficient information'},
]
const date = (value:string) => new Date(value).toLocaleString()

function CaseCard({row,refresh}: {row:DisputeCase;refresh:()=>void}) {
  const api=useApi(); const act=useAction()
  const [expanded,setExpanded]=useState(false)
  const [outcome,setOutcome]=useState<DisputeOutcome>('resolved_no_violation')
  const [reason,setReason]=useState('')
  const [busy,setBusy]=useState(false)
  const pendingAppeal=!!row.appeal && !row.decisions.some(d=>d.appeal_id===row.appeal?.dispute_appeal_id)
  const run=async(fn:()=>Promise<unknown>,success:string)=>{setBusy(true);const result=await act(fn,success);setBusy(false);if(result.ok)refresh()}
  return <article className="card p-4" aria-label={`Dispute ${row.dispute_id}`}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h3 className="font-bold text-forest-deep">{row.parent_name} and {row.tutor_name}</h3>
        <p className="text-xs">Case {row.dispute_id} · enquiry {row.enquiry_id} · {row.reason.replaceAll('_',' ')} · reported {date(row.created_at)}</p>
      </div><StatusPill status={row.status}/>
    </div>
    {row.is_urgent_safety&&<p className="mt-2 flex items-center gap-2 text-sm font-semibold text-danger"><ShieldAlert className="size-4"/>Urgent safety report · temporary restriction is unavailable because the account system only supports full suspension.</p>}
    <p className="mt-2 text-sm">{row.description}</p>
    <p className="mt-1 text-xs">Reported by {row.reporter_name} · incident {date(row.incident_at)} · response deadline {date(row.response_deadline)}</p>
    {row.withdrawn_at&&<p className="mt-1 text-xs text-amber-ink">Reporter requested withdrawal at {date(row.withdrawn_at)}{row.is_urgent_safety?'; urgent safety review remains open.':'.'}</p>}
    {row.status==='Awaiting other party'&&<Button size="sm" variant="secondary" className="mt-3" loading={busy} onClick={()=>void run(()=>api.admin.startDisputeReview(row.dispute_id),'Dispute moved to admin review.')}>Start admin review</Button>}
    <Button size="sm" variant="ghost" className="mt-2" aria-expanded={expanded} onClick={()=>setExpanded(v=>!v)}>{expanded?'Hide case details':'View case details and history'}</Button>
    {expanded&&<div className="mt-3 space-y-3 border-t border-line pt-3">
      <section><h4 className="font-semibold">Party statements</h4><p className="text-xs">{row.reporter_name} (report)</p><p className="whitespace-pre-wrap text-sm">{row.description}</p>
        {row.responses.map(r=><div key={`${r.responder_user_id}-${r.created_at}`} className="mt-2 rounded-lg bg-ivory p-3"><p className="text-xs">{r.responder_name} · {date(r.created_at)}</p><p className="whitespace-pre-wrap text-sm">{r.response_text}</p></div>)}
        {!row.responses.length&&<p className="text-sm text-body">No response has been received.</p>}
      </section>
      <section><h4 className="font-semibold">Evidence references</h4>{row.evidence.length?<ul className="list-inside list-disc text-sm">{row.evidence.map(e=><li key={e.dispute_evidence_id}>{e.label}: <span className="break-all font-mono text-xs">{e.reference}</span></li>)}</ul>:<p className="text-sm text-body">No evidence references supplied.</p>}</section>
      {row.appeal&&<section className="rounded-lg bg-amber/10 p-3"><h4 className="font-semibold">Appeal · {row.appeal.appellant_name}</h4><p className="whitespace-pre-wrap text-sm">{row.appeal.reason}</p>{pendingAppeal&&<p className="mt-1 text-xs">Appeal pending a different active admin reviewer.</p>}</section>}
      <section><h4 className="font-semibold">Admin decision history</h4>{row.decisions.length?<ol className="space-y-2">{row.decisions.map(d=><li key={d.dispute_decision_id} className="rounded-lg bg-sage/20 p-3 text-sm"><b>{d.appeal_id?'Appeal decision':'Initial decision'} · {d.outcome.replaceAll('_',' ')}</b><p>{d.reason}</p><p className="text-xs">{d.reviewer_name} · {date(d.decided_at)}</p></li>)}</ol>:<p className="text-sm text-body">No admin decision recorded.</p>}</section>
      {row.status==='Under admin review'&&(row.responses.length===0&&Date.now()<Date.parse(row.response_deadline)?<p className="border-t border-line pt-3 text-sm">The other party can respond until {date(row.response_deadline)}. An admin decision is available after a response or when that window ends.</p>:<form className="grid gap-2 border-t border-line pt-3" onSubmit={e=>{e.preventDefault();if(!reason.trim())return;void run(()=>pendingAppeal?api.admin.decideDisputeAppeal(row.dispute_id,row.appeal!.dispute_appeal_id,outcome,reason.trim()):api.admin.decideDispute(row.dispute_id,outcome,reason.trim()),pendingAppeal?'Appeal decision recorded.':'Dispute decision recorded.')}}>
        <h4 className="font-semibold">Record {pendingAppeal?'appeal':'case'} outcome</h4>
        <select aria-label="Dispute outcome" className="input" value={outcome} onChange={e=>setOutcome(e.target.value as DisputeOutcome)}>{OUTCOMES.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select>
        <textarea aria-label="Decision reason" className="input min-h-24" required maxLength={5000} value={reason} onChange={e=>setReason(e.target.value)} placeholder="Record the decision reason"/>
        <Button size="sm" disabled={!reason.trim()} loading={busy}>Save decision</Button>
      </form>)}
    </div>}
  </article>
}

export default function AdminDisputesPanel(){
  const api=useApi(); const act=useAction()
  const [status,setStatus]=useState<DisputeCaseStatus|''>('')
  const [enquiryId,setEnquiryId]=useState(''); const [reporterId,setReporterId]=useState(''); const [interactionId,setInteractionId]=useState('')
  const [reason,setReason]=useState<DisputeReason>('other'); const [description,setDescription]=useState('')
  const [incidentAt,setIncidentAt]=useState(''); const [urgent,setUrgent]=useState(false); const [createBusy,setCreateBusy]=useState(false)
  const [evidenceReference,setEvidenceReference]=useState(''); const [evidenceLabel,setEvidenceLabel]=useState('')
  const cases=usePagedQuery((a,offset,limit)=>a.admin.disputeCases({status:status||null,offset,limit}),[status],{pageSize:PAGE_SIZE_MAX,idOf:r=>r.dispute_id})
  const refresh=()=>{cases.refetch()}
  if(!apiIsLive)return <p className="text-sm">Dispute management is available when connected to the TutorLink API.</p>
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm">Private case records, responses, evidence references and append-only decisions.</p><label className="text-sm font-semibold">Filter by status <select className="input ml-2 w-auto py-1.5" value={status} onChange={e=>setStatus(e.target.value as DisputeCaseStatus|'')}><option value="">All cases</option>{STATUSES.map(s=><option key={s}>{s}</option>)}</select></label></div>
    <details className="card p-4"><summary className="cursor-pointer font-semibold">Create a dispute from a report</summary><form className="mt-3 grid gap-2" onSubmit={async e=>{e.preventDefault();if(!enquiryId||!reporterId||!incidentAt||!description.trim())return;const evidence=evidenceReference.trim()&&evidenceLabel.trim()?[{reference:evidenceReference.trim(),label:evidenceLabel.trim()}]:[];const input:CreateDisputeInput={interaction_id:interactionId?interactionId as Id:null,reason,description:description.trim(),incident_at:new Date(incidentAt).toISOString(),is_urgent_safety:urgent,evidence};setCreateBusy(true);const result=await act(()=>api.admin.createDisputeFromReport(enquiryId as Id,reporterId as Id,input),'Dispute case created.');setCreateBusy(false);if(result.ok){setDescription('');setIncidentAt('');setEvidenceReference('');setEvidenceLabel('');refresh()}}}>
      <p className="text-xs">Enter the existing enquiry and involved reporter IDs from the report. The API verifies both identities against that enquiry.</p>
      <div className="grid gap-2 sm:grid-cols-2"><label className="grid gap-1 text-xs font-semibold">Enquiry ID<input className="input" inputMode="numeric" required value={enquiryId} onChange={e=>setEnquiryId(e.target.value)}/></label><label className="grid gap-1 text-xs font-semibold">Reporter user ID<input className="input" inputMode="numeric" required value={reporterId} onChange={e=>setReporterId(e.target.value)}/></label></div>
      <label className="grid gap-1 text-xs font-semibold">Related interaction ID (optional)<input className="input" inputMode="numeric" value={interactionId} onChange={e=>setInteractionId(e.target.value)}/></label>
      <label className="grid gap-1 text-xs font-semibold">Reason<select className="input" value={reason} onChange={e=>setReason(e.target.value as DisputeReason)}>{['safety','harassment','lesson_concern','miscommunication','scheduling','other'].map(v=><option key={v} value={v}>{v.replaceAll('_',' ')}</option>)}</select></label>
      <label className="grid gap-1 text-xs font-semibold">Incident description<textarea className="input min-h-20" required maxLength={5000} value={description} onChange={e=>setDescription(e.target.value)}/></label>
      <label className="grid gap-1 text-xs font-semibold">Incident date and time<input type="datetime-local" className="input" required value={incidentAt} onChange={e=>setIncidentAt(e.target.value)}/></label>
      <div className="grid gap-2 sm:grid-cols-2"><label className="grid gap-1 text-xs font-semibold">Evidence reference (optional)<input className="input" maxLength={2048} value={evidenceReference} onChange={e=>setEvidenceReference(e.target.value)}/></label><label className="grid gap-1 text-xs font-semibold">Evidence label<input className="input" maxLength={200} value={evidenceLabel} onChange={e=>setEvidenceLabel(e.target.value)}/></label></div>
      {Boolean(evidenceReference.trim())!==Boolean(evidenceLabel.trim())&&<p role="alert" className="text-xs text-danger">Enter both the evidence reference and its label, or leave both blank.</p>}
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={urgent} onChange={e=>setUrgent(e.target.checked)}/>Urgent safety report</label>
      <Button size="sm" disabled={createBusy||!description.trim()||Boolean(evidenceReference.trim())!==Boolean(evidenceLabel.trim())} loading={createBusy}>Create case</Button>
    </form></details>
    {cases.status==='error'?cases.errorKind==='forbidden'?<p role="alert" className="rounded-lg bg-danger/10 p-4 text-sm text-danger">Access denied. Only active administrators can view dispute cases.</p>:<LoadError title="We couldn’t load disputes" message={cases.error} onRetry={cases.refetch}/>:!cases.data?<LoadingBlock rows={3}/>:cases.data.length===0?<EmptyState icon={<AlertTriangle className="size-6"/>} title="No dispute cases">New reports will appear here for active admins.</EmptyState>:<div className="space-y-3">{cases.data.map(row=><CaseCard key={row.dispute_id} row={row} refresh={refresh}/>)}</div>}
    {cases.hasMore&&<div className="text-center"><Button variant="secondary" loading={cases.loadingMore} onClick={cases.loadMore}>Show more disputes</Button>{cases.moreError&&<p role="alert" className="text-sm text-danger">{cases.moreError}</p>}</div>}
  </div>
}
