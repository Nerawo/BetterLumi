import {useState,type ReactNode} from 'react';
import {DraftIngredientRow} from './DraftIngredientRow';
import {DraftConfirmation} from './RecipeDraftJournal';
import {useTranslation} from 'react-i18next';
import './directory-object-row.css';
import './directory-object-locale';

export function DirectoryObjectRow({children,name,kind,duplicate,remove}:{
 children:ReactNode;name:string;kind:'recipe'|'ingredient';duplicate:()=>void;remove?:()=>void;
}){
 const {t}=useTranslation();
 const [confirming,setConfirming]=useState(false);
 const request=()=>setConfirming(true);
 const deleteLabel=t(kind==='recipe'?'deleteRecipeAction':'deleteIngredientAction',{name});
 return <>
  <DraftIngredientRow id={kind} name={name} directory={{hold:request,deleteLabel}} onDelete={remove}>
   <div className="object-row-content">{children}</div>
   <div className="object-row-actions">
    <button type="button" onClick={request} aria-label={t(kind==='recipe'?'duplicateRecipeAction':'duplicateIngredientAction',{name})}>{t('duplicateObject')}</button>
    {remove&&<button type="button" onClick={remove} aria-label={deleteLabel}>{t('delete')}</button>}
   </div>
  </DraftIngredientRow>
  {confirming&&<DraftConfirmation title={t('duplicateQuestion')} description={t(kind==='recipe'?'copyRecipeQuestion':'copyIngredientQuestion',{name})}
    action={t('duplicateObject')} onCancel={()=>setConfirming(false)} onConfirm={()=>{setConfirming(false);duplicate()}}/>}
 </>;
}
