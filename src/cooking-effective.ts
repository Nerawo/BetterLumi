import {convertRecipeLine} from './recipe-draft-units';
import {scaleNutrition,unknownNutrition,type FamilyLine,type TemplateLine,type Recipe,type RecipeLine} from './domain';
import {recipeServingLines,recipeYield} from './recipe-nutrition';
import {cookingSelection,addCookingIngredient,replaceCookingIngredient,changeCookingServings,removeCookingIngredient,setCookingQuantity,cookingFingerprint,validateCookingSession,visibleCookingEntries,type CookingSession} from './cooking-journal';
import {storageNutritionEqual} from './food-storage-model';
import {lineNutrition,zeroNutrition} from './line-nutrition';
export function requantifyLine(line:RecipeLine,quantity:number):RecipeLine{
 if(!Number.isFinite(quantity)||quantity<0)throw Error('Invalid ingredient quantity');
 const basis=line.quantity>0?{quantity:line.quantity,nutrition:line.nutrition}:line.zeroQuantityReference;
 const {zeroQuantityReference:_,...rest}=line;
 const nutrition=quantity===0?zeroNutrition():basis?scaleNutrition(basis.nutrition,quantity/basis.quantity):unknownNutrition();
 if(Object.values(nutrition).some(n=>n!==null&&(!Number.isFinite(n)||n<0)))throw Error('Invalid ingredient nutrition');
 return {...rest,quantity,nutrition,...(quantity===0&&basis?{zeroQuantityReference:structuredClone(basis)}:{})};
}
export function cookingJournalLines(recipe:Recipe,session:CookingSession):TemplateLine[]{
 validateCookingSession(session);if(session.recipeId!==recipe.id)throw Error('Wrong cooking recipe');
 if(session.entries.length!==recipe.lines.length)throw Error('Recipe changed; reopen preparation');
 const lines=recipeServingLines(recipe,session.servings).flatMap<TemplateLine>((line,index)=>{
  const entry=session.entries[index];if(!entry||entry.lineId!==recipe.lines[index].lineId||entry.fingerprint!==cookingFingerprint(recipe.lines[index]))throw Error('Recipe changed; reopen preparation');
  if(session.ingredientChanges?.removedEntries.some(r=>r.entryId===entry.id))return [];
  const replacement=session.ingredientChanges?.replacements?.find(r=>r.entryId===entry.id);
  if(replacement)return recipeServingLines({servings:replacement.servings,lines:[{...(replacement.member??replacement.line),groupId:line.groupId}]},session.servings);
  if(line.source==="family")return [line];
  return [{...line,...(session.version>=3?{lineId:entry.id}:{})}];
 });
 return [...lines,...(session.ingredientChanges?.addedLines.flatMap(a=>recipeServingLines({servings:a.servings,lines:[{...(a.member??a.line),groupId:a.line.groupId}]},session.servings))??[])];
}
export function cookingPreparationLines(recipe:Recipe,session:CookingSession):RecipeLine[]{
 return cookingJournalLines(recipe,session).map(line=>{
  if(line.source==='family')throw Error('familyUnavailable');
  return line;
 });
}
export function effectiveCookingRecipe(recipe:Recipe,session:CookingSession):Recipe<RecipeLine>{
 const entries=visibleCookingEntries(session);
 const lines=cookingPreparationLines(recipe,session).map((line,index)=>{
  const entry=entries[index];
  const override=session.quantityOverrides?.find(o=>o.entryId===entry.id&&o.fingerprint===entry.fingerprint&&o.unit===line.unit&&o.servings===session.servings);
  return requantifyLine(line,override?.quantity??line.quantity);
 });
 return {...recipe,servings:session.servings,lines};
}
/** Convert the derived snapshot and absolute override independently so restoring the override
 * still restores the recipe-derived amount in the chosen unit. */
export function changeCookingUnit(recipe:Recipe,session:CookingSession,id:string,unit:string,factors:ReadonlyMap<string,number>){
 const index=visibleCookingEntries(session).findIndex(entry=>entry.id===id);
 const line=cookingJournalLines(recipe,session)[index];
 if(!line||line.source==='family')throw Error('Unknown preparation ingredient');
 if(line.unit===unit)return session;
 const converted=convertRecipeLine(line,unit,factors);
 if(!converted)throw Error('Unsupported unit conversion');
 const change=cookingSelection(session,id);
 if(change?.line.source==='family')throw Error('Unsupported family unit conversion');
 let next=replaceCookingIngredient(session,id,converted,undefined,change?.explicitConcrete);
 const override=session.quantityOverrides?.find(o=>o.entryId===id);
 if(override){
  const actual=convertRecipeLine(requantifyLine(line,override.quantity),unit,factors);
  if(!actual)throw Error('Unsupported quantity conversion');
  next=setCookingQuantity(next,id,actual.quantity,unit);
 }
 return {...next,checked:session.checked};
}
export const normalizedCookingLines=(recipe:Recipe,session:CookingSession)=>effectiveCookingRecipe(recipe,session).lines.map(l=>requantifyLine(l,l.quantity===0?0:l.quantity*(recipeYield(recipe)/session.servings)));

/** Amounts are for the entire preparation, before the meal's consumption percentage. */
export interface MealPreparation {
 servings:number;
 lines:RecipeLine[];
 unresolved?:FamilyLine[];
 slots?:FamilyLine[];
 baseline:Recipe;
}
export function initializeMealPreparation(recipe:Recipe,fresh:CookingSession,draft:MealPreparation){
 if(draft.baseline.id!==recipe.id||draft.baseline.revision!==recipe.revision)throw Error('Recipe changed before preparation');
 const baseline=recipeServingLines(draft.baseline,draft.servings);
 const entries=fresh.entries.map((entry,index)=>({...entry,id:baseline[index].lineId!}));
 let session=changeCookingServings({...fresh,entries,legacyMappings:fresh.legacyMappings.map(m=>({...m,id:entries[m.index].id}))},draft.servings);
 const retained=new Set<RecipeLine>();
 for(const [index,base] of baseline.entries()){
  const line=draft.lines.find(l=>l.lineId===base.lineId);
  const pending=draft.unresolved?.find(slot=>slot.lineId===base.lineId);
  if(!line&&pending&&base.source==='family'){
   if(pending.unit!==base.unit)throw Error('familyUpdateUnit');
   if(pending.quantity!==base.quantity)session=setCookingQuantity(session,entries[index].id,pending.quantity,pending.unit);
   continue;
  }
  if(!line){session=removeCookingIngredient(session,entries[index].id);continue}
  if(base.source==='family'&&draft.slots){
   const slot=draft.slots.find(s=>s.lineId===base.lineId);
   session=slot?replaceCookingIngredient({...session,version:6},entries[index].id,slot,line)
    :replaceCookingIngredient(session,entries[index].id,line,undefined,true);
   retained.add(line);
   continue;
  }
  if(base.source==="family"||line.ingredientId!==base.ingredientId||(line.source??'pantry')!==(base.source??'pantry')||line.sourceBatchId!==base.sourceBatchId||line.unit!==base.unit||line.quantityBasis!==base.quantityBasis||
     line.name!==base.name||!storageNutritionEqual(requantifyLine(base,line.quantity).nutrition,lineNutrition(line))){
   session=base.source==='family'&&(base.unit!==line.unit||base.referenceIngredientId||session.version===6)
    ?replaceCookingIngredient(session,entries[index].id,base,line):replaceCookingIngredient(session,entries[index].id,line);
   retained.add(line);
   continue;
  }
  retained.add(line);
  if(line.quantity!==base.quantity)session=setCookingQuantity(session,entries[index].id,line.quantity,line.unit);
 }
 for(const line of draft.lines){
  if(!retained.has(line))session=addCookingIngredient(session,line,line.lineId);
 }
 return session;
}
