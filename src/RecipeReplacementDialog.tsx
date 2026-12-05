import {useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import {isBuiltInRecipe} from './data/builtInRecipes';
import {type FamilyCatalog} from './families';
import {type AuditMatch,replaceSelectedReferences} from './family-recipe-replacement';
import {foodUnitLabel} from './ingredient-preferences';
import {journalEditValue} from './journal-quantity';
import {ChevronDown} from 'lucide-react';
import {DraftUnitPicker} from './DraftUnitPicker';
import {Modal} from './ui';
import './families.css';
import './family-locale';

function DestinationMenu({match,value,disabled,onChoose}:{match:AuditMatch;value:string;disabled:boolean;onChoose:(id:string)=>void}){
 const {t}=useTranslation();
 const [open,setOpen]=useState(false);
 const label=match.destinations.find(d=>d.id===value)?.name??t('familyAuditChoose');
 return <DraftUnitPicker open={open} setOpen={setOpen} withinDialog units={{
  name:match.line.name,accessibleLabel:t('familyAuditDestination',{name:match.line.name})+' · '+label,
  value,label,fixed:false,disabled,options:match.destinations.map(d=>({value:d.id,label:d.name,disabled:!d.allowed})),change:onChoose
 }} triggerContent={<><span>{label}</span><ChevronDown size={13} aria-hidden="true"/></>}/>;
}

export function RecipeReplacementDialog({matches,catalog,familyName,membershipSave=false,close}:{
 matches:AuditMatch[];catalog:FamilyCatalog;familyName?:string;membershipSave?:boolean;close:()=>void
}){
 const {t,i18n}=useTranslation();
 const global=familyName===undefined;
 const [choices,setChoices]=useState<Record<string,string>>({});
 const destination=(match:AuditMatch)=>match.destinations.length===1?match.destinations[0]:match.destinations.find(d=>d.id===choices[match.key]);
 const selectableKeys=matches.filter(m=>destination(m)?.allowed).map(m=>m.key);
 const [selected,setSelected]=useState<string[]>(()=>selectableKeys);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const saving=useRef(false);
 const selectedMatches=matches.filter(m=>selected.includes(m.key));
 const recipeCount=new Set(selectedMatches.map(m=>m.recipeId)).size;
 const groups=new Map<string,AuditMatch[]>();
 for(const match of matches){
  const rows=groups.get(match.recipeId);
  if(rows)rows.push(match);else groups.set(match.recipeId,[match]);
 }
 function choose(match:AuditMatch,id:string){
  if(id===choices[match.key])return;
  setChoices(prev=>({...prev,[match.key]:id}));
  setSelected(prev=>prev.filter(key=>key!==match.key));
 }
 function row(match:AuditMatch){
  const target=destination(match);
  const ambiguous=match.destinations.length>1;
  const review=!match.allowed||target?.allowed===false;
  const note=review&&<small className="family-replace-review">{isBuiltInRecipe({id:match.recipeId})?t('familyReadOnlyRecipe'):t('familyReviewUnit')}</small>;
  const checkbox=<input type="checkbox" aria-label={global?match.line.name:undefined} checked={selected.includes(match.key)} disabled={!target?.allowed||busy}
   onChange={()=>setSelected(ids=>ids.includes(match.key)?ids.filter(id=>id!==match.key):[...ids,match.key])}/>;
  const amount=<span className="family-replace-amount">{journalEditValue(match.line.quantity)} {foodUnitLabel(catalog.choices.get(match.line.ingredientId)??null,match.line.unit,i18n.language,catalog.preferences[match.line.ingredientId])}</span>;
  if(global)return <div key={match.key} className="family-audit-line">
   <label className="family-audit-approval">{checkbox}</label>
   <div className="family-audit-relation">
    <span className="family-audit-source">{match.line.name}</span><span className="family-audit-arrow" aria-hidden="true">→</span>
    {ambiguous?<DestinationMenu match={match} value={choices[match.key]??''} disabled={busy||!match.allowed} onChoose={id=>choose(match,id)}/>
     :<span className="family-audit-target">{target?.name}</span>}
   </div>
   {amount}{note}
  </div>;
  return <div key={match.key}><label className="family-recipe-match">
   {checkbox}<span className="family-replace-recipe">{match.name}</span>{amount}
   <small className="family-replace-ingredient">{match.line.name}</small>{note}
  </label></div>;

 }
  return <Modal title={t(global&&!membershipSave?'familyAuditTitle':'familyReplaceTitle')} close={busy?()=>{}:close} className="recipe-editor-modal journal-recipe-editor family-replace-modal">
   <div className="family-replace-intro">
    <p>{global?t('familyAuditDescription'):t('familyReplaceDescription',{family:familyName})}</p>
    <p className="family-replace-note">{t('familyReplaceNote')}</p>
   </div>
   <div className="family-replace-toolbar">
    <span role="status">{t('familyReplaceSelection',{selected:selected.length,total:matches.length})}</span>
    <div className="family-replace-actions">
     <button type="button" disabled={busy||selected.length===selectableKeys.length} onClick={()=>setSelected(selectableKeys)}>{t('familySelectAll')}</button>
     <span aria-hidden="true">·</span>
     <button type="button" disabled={busy||!selected.length} onClick={()=>setSelected([])}>{t('familyDeselectAll')}</button>
    </div>
   </div>
   <div className="recipe-editor-scroll family-replace-list">
    {global?Array.from(groups,([id,rows])=><section key={id} className="family-audit-recipe" aria-label={rows[0].name}>
     <h3 className="family-audit-group">{rows[0].name}</h3>
     {rows.map(row)}
    </section>):matches.map(row)}
   </div>
   {error&&<p className="family-replace-error" role="alert">{error}</p>}
   <div className="form-actions recipe-editor-footer">
    <button disabled={busy} onClick={close}>{t(global?'cancel':'familyReplaceLater')}</button>
    <button className="primary" disabled={busy||!selected.length} onClick={async()=>{
     if(saving.current)return;saving.current=true;setBusy(true);
     try{await replaceSelectedReferences(selectedMatches.map(match=>({match,familyId:destination(match)!.id,requiresUniqueFamily:global&&!membershipSave&&match.destinations.length===1})));close()}catch(e){setError(t(e instanceof Error?e.message:'failedMessage'))}finally{saving.current=false;setBusy(false)}
    }}>{global?t('familyAuditReplace',{count:selected.length}):t('familyReplaceSelected',{count:recipeCount})}</button>
   </div>
  </Modal>;
}
