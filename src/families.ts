import {familyTagPrefix,saveFamilyTags} from './family-tags';
import {validateFamilies,checkPreparedMember,templateFromPreparation} from './family-contract';
import {db, type IngredientFamily} from './db';
import {recipes,putRecipeWithStockReferences,type Recipe,type FamilyLine,type RecipeLine,type PantryItem} from './domain';
import {builtInFoods} from './data/builtInFoods';
import {recipeUnitFactors} from './recipe-draft-units';
import {foodUnitLabel,preferredFoodUnit,baseUnit,personalNutrition,ingredientPreferencePrefix,ingredientPreferenceRows,type IngredientPreference} from './ingredient-preferences';
import {type FoodChoice,referenceName} from './reference-library';
import {COOKING_PREFIX,type CookingSession} from './cooking-journal';

export function concreteRecipe(recipe:Recipe):recipe is Recipe<RecipeLine>{return recipe.lines.every(l=>l.source!=='family')}
export function concreteLines(recipe:Recipe){if(!concreteRecipe(recipe))throw Error('familyUnavailable');return recipe.lines}
export type FamilyCatalog=ReturnType<typeof familyCatalog>;
export function familyCatalog(families:IngredientFamily[],items:PantryItem[],preferences:Record<string,IngredientPreference>){
 const choices=new Map<string,FoodChoice>();
 for(const item of builtInFoods)choices.set(item.id,{kind:'built-in',item});
 for(const item of items)if(!item.deletedAt)choices.set(item.id,{kind:'user',item});
 return {families:families.filter(f=>!f.deletedAt),choices,preferences};
}
export function memberName(c:FoodChoice,language:string){return c.kind==='user'?c.item.name:referenceName(c.item,language)}
export function familyMembers(f:IngredientFamily,c:FamilyCatalog){
 return f.memberIds.flatMap(id=>{const choice=c.choices.get(id);return choice&&!c.preferences[id]?.archived?[choice]:[]});
}
export function commonUnits(f:IngredientFamily,c:FamilyCatalog){
 const factors=familyMembers(f,c).map(m=>recipeUnitFactors(m,c.preferences[m.item.id]));
 return (['g','mL'] as const).filter(unit=>factors.length>0&&factors.every(m=>m.has(unit)));
}
export function defaultFamilyUnit(family:IngredientFamily,catalog:FamilyCatalog){
 const members=familyMembers(family,catalog);
 const commonPhysical=commonUnits(family,catalog)[0];
 if(commonPhysical||!members.length)return commonPhysical??'g';
 const first=members[0],preferred=preferredFoodUnit(first,catalog.preferences[first.item.id]);
 return members.every(m=>recipeUnitFactors(m,catalog.preferences[m.item.id]).has(preferred))?preferred:'g';
}
export function familyRecipeLine(family:Pick<IngredientFamily,'id'|'name'>,amount:Pick<FamilyLine,'lineId'|'groupId'|'quantity'|'unit'|'referenceIngredientId'>):FamilyLine{
 return {...amount,source:'family',familyId:family.id,name:family.name};
}
export function familyUnitLabel(line:FamilyLine,unit:string,catalog:FamilyCatalog,language:string){
 const reference=line.referenceIngredientId&&catalog.choices.get(line.referenceIngredientId);
 const family=catalog.families.find(f=>f.id===line.familyId);
 const owner=reference&&recipeUnitFactors(reference,catalog.preferences[reference.item.id]).has(unit)?reference:
  family&&familyMembers(family,catalog).find(member=>recipeUnitFactors(member,catalog.preferences[member.item.id]).has(unit));
 return owner?foodUnitLabel(owner,unit,language,catalog.preferences[owner.item.id]):unit;
}
export function familyAmount(line:FamilyLine,target:FoodChoice,c:FamilyCatalog){
 if(!Number.isFinite(line.quantity)||line.quantity<0)return null;
 const preference=c.preferences[target.item.id];
 const preferred=preferredFoodUnit(target,preference);
 const factors=recipeUnitFactors(target,preference);
 const destination=factors.get(preferred);
 if(!destination)return null;
 const direct=factors.get(line.unit);
 // Interpret the count on the selected member first, even if the reference
 // defines a different weight for a slice, cup or piece.
 if(direct&&line.unit===preferred)return {quantity:line.quantity,unit:preferred};
 let quantity:number;
 if(direct){
  quantity=line.quantity*(direct/destination);
 }else{
  const reference=line.referenceIngredientId&&c.choices.get(line.referenceIngredientId);
  const physicalUnit=baseUnit(target),targetBase=factors.get(physicalUnit);
  if(!reference||baseUnit(reference)!==physicalUnit||!targetBase)return null;
  const referenceFactors=recipeUnitFactors(reference,c.preferences[reference.item.id]);
  const source=referenceFactors.get(line.unit),referenceBase=referenceFactors.get(physicalUnit);
  if(!source||!referenceBase)return null;
  const physicalQuantity=line.quantity*(source/referenceBase);
  quantity=physicalQuantity*(targetBase/destination);
 }
 return Number.isFinite(quantity)&&(quantity>0||line.quantity===0)?{quantity,unit:preferred}:null;
}
export function familyCandidates(line:Pick<FamilyLine,'familyId'>,c:FamilyCatalog){
 const f=c.families.find(f=>f.id===line.familyId);
 if(!f)return [];
 const members=familyMembers(f,c),active=members.filter(m=>f.inUseIds.includes(m.item.id));
 return active.length?active:members;
}
export function familyOptions(line:FamilyLine,c:FamilyCatalog){
 return familyCandidates(line,c).filter(member=>familyAmount(line,member,c)!==null);
}
export function familySnapshot(line:FamilyLine,choice:FoodChoice,c:FamilyCatalog,language:string):RecipeLine{
 if(!familyOptions(line,c).some(m=>m.item.id===choice.item.id))throw Error('familyUnavailable');
 const {quantity,unit}=familyAmount(line,choice,c)!;
 const nutrition=personalNutrition(choice,quantity,unit,c.preferences[choice.item.id]);
 return {lineId:line.lineId,groupId:line.groupId,name:memberName(choice,language),ingredientId:choice.item.id,
   quantity,unit,nutrition,...(line.quantity===0?{zeroQuantityReference:{quantity:1,nutrition:personalNutrition(choice,1,unit,c.preferences[choice.item.id])}}:{})};
}
export function familyResolution(line:FamilyLine,c:FamilyCatalog){
 const options=familyOptions(line,c),family=c.families.find(f=>f.id===line.familyId);
 if(!options.length)return {kind:'unavailable' as const,options};
 if(options.length===1&&family?.inUseIds.includes(options[0].item.id))
  return {kind:'automatic' as const,options,member:options[0]};
 return {kind:'requires-selection' as const,options};
}
export function automaticMember(line:FamilyLine,c:FamilyCatalog){
 return familyResolution(line,c).member;
}
export async function saveFamily(f:IngredientFamily, tagIds?:string[]){
 return db.transaction('rw',[db.ingredientFamilies,db.ingredients,db.settings,db.table('ingredientTags')],async()=>{
  const all=await db.ingredientFamilies.toArray(),old=all.find(r=>r.id===f.id);
  if(old&&(old.deletedAt||old.revision!==f.revision))throw Error('familyChanged');
  const next={...f,name:f.name.trim(),alternateName:f.alternateName.trim(),updatedAt:new Date().toISOString(),revision:old?old.revision+1:1};
  const prefs=ingredientPreferenceRows(await db.settings.bulkGet(next.inUseIds.map(id=>ingredientPreferencePrefix+id)).then(rows=>rows.flatMap(row=>row?[row]:[])));
  if(next.inUseIds.some(id=>prefs[id]?.archived))throw Error("familyChanged");
  validateFamilies([...all.filter(r=>r.id!==f.id),next],await db.ingredients.toArray(),[]);
  await db.ingredientFamilies.put(next);
  if(tagIds)await saveFamilyTags(next.id,tagIds);
  return next.memberIds.filter(id=>!old?.memberIds.includes(id));
 });
}
export async function deleteFamily(f:IngredientFamily){
 return db.transaction('rw',db.ingredientFamilies,recipes,db.settings,async()=>{
  const old=await db.ingredientFamilies.get(f.id);
  if(!old||old.revision!==f.revision)throw Error('familyChanged');
  const used=(await recipes.toArray()).filter(r=>r.lines.some(l=>l.source==='family'&&l.familyId===f.id));
  const sessions=await db.settings.where('key').startsWith(COOKING_PREFIX).toArray();
  if(used.some(r=>!r.deletedAt)||sessions.some(row=>{
   const s:CookingSession=JSON.parse(row.value);
   return s.status==='active'&&([...s.ingredientChanges?.addedLines??[],...s.ingredientChanges?.replacements??[]].some(change=>change.line.source==='family'&&change.line.familyId===f.id)||s.entries.some(e=>{const fp=JSON.parse(e.fingerprint);return fp[0]==='family'&&fp[1]===f.id}));
  }))throw Error('familyReferenced');
  const now=new Date().toISOString();
  await db.settings.delete(familyTagPrefix+f.id);
  await db.ingredientFamilies.update(f.id,{deletedAt:now,updatedAt:now,revision:f.revision+1,memberIds:[],inUseIds:[]});
 });
}
export async function saveFamilyRecipe(recipe:Recipe){
 if(concreteRecipe(recipe)){await putRecipeWithStockReferences(recipe);return}
 return db.transaction('rw',recipes,db.ingredientFamilies,db.foodBatches,db.ingredients,db.settings,async()=>{
  const families=await db.ingredientFamilies.toArray(),items=await db.ingredients.toArray();
  validateFamilies(families,items,[recipe]);
  const customLines=recipe.lines.filter((l):l is FamilyLine=>l.source==='family'&&l.unit!=='g'&&l.unit!=='mL');
  if(customLines.length){
   const prefs=ingredientPreferenceRows(await db.settings.where('key').startsWith(ingredientPreferencePrefix).toArray());
   const catalog=familyCatalog(families,items,prefs);
   if(customLines.some(line=>!familyOptions(line,catalog).length))throw Error('familyUnavailable');
  }
  await putRecipeWithStockReferences(recipe);
 });
}

export async function saveMealRecipeVersion(original:Recipe|undefined,prepared:Recipe<RecipeLine>,historical:boolean){
 if(!original||concreteRecipe(original)){await putRecipeWithStockReferences(prepared);return}
 return db.transaction('rw',recipes,db.ingredientFamilies,db.foodBatches,db.ingredients,db.settings,async()=>{
  const current=await recipes.get(original.id);
  if(!current||current.deletedAt||current.revision!==original.revision)throw Error('familyChanged');
  const products=new Map(prepared.lines.map(l=>[l.lineId,l]));
  // Older meal snapshots may predate the template's family slots.
  if(historical&&original.lines.some(l=>l.source==='family'&&!products.has(l.lineId)))throw Error('familyUpdateUnit');
  const lines=templateFromPreparation(original,prepared.lines);
  for(const slot of lines)if(slot.source==='family'){
   checkPreparedMember(await db.ingredientFamilies.get(slot.familyId),slot,products.get(slot.lineId));
  }
  await saveFamilyRecipe({...prepared,lines});
 });
}
