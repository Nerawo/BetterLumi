import {useState} from 'react';
import {useTranslation} from 'react-i18next';
import {Search} from 'lucide-react';
import type {IngredientFamily} from './db';
import {Modal} from './ui';

export function IngredientFamilyPicker({families,selected,locked,confirm,close}:{families:IngredientFamily[];selected:string[];locked?:string;confirm:(changes:Map<string,boolean>)=>void;close:()=>void}){
 const {t}=useTranslation(),[search,setSearch]=useState(''),[changes,setChanges]=useState(new Map<string,boolean>());
 const query=search.trim().toLocaleLowerCase();
 const matches=families.filter(f=>[f.name,f.alternateName].some(name=>name.toLocaleLowerCase().includes(query)));
 return <Modal title={t('ingredientJoinFamily')} close={close} className="ingredient-picker-modal ingredient-family-picker">
  <label className="search"><Search size={16}/><input type="search" aria-label={t('familyName')} placeholder={t('familyName')} value={search} onChange={e=>setSearch(e.target.value)}/></label>
  <div className="ingredient-picker-results">{matches.map(f=><label className="ingredient-picker-result family-membership-option" key={f.id}>
   <input type="checkbox" checked={changes.get(f.id)??selected.includes(f.id)} disabled={locked===f.id} onChange={e=>setChanges(new Map(changes).set(f.id,e.target.checked))}/><span>{f.name||t('familyTitle')}</span>
  </label>)}{!matches.length&&<p className="collection-empty">{t('emptySearch')}</p>}</div>
  <div className="form-actions member-picker-footer"><button type="button" onClick={close}>{t('cancel')}</button><button type="button" className="primary" onClick={()=>confirm(changes)}>{t('confirmFamilies')}</button></div>
 </Modal>;
}
