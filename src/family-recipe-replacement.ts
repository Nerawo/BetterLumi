import {db,recipes,type Recipe,type RecipeLine,type FamilyLine} from './domain';
import type {IngredientFamily} from './db';
import {newId} from './ids';
import {familyCatalog,familyOptions,familyRecipeLine,type FamilyCatalog} from './families';
import {ingredientPreferenceRows,ingredientPreferencePrefix} from './ingredient-preferences';
import {recipeUnitFactors} from './recipe-draft-units';
import {isBuiltInRecipe} from './data/builtInRecipes';
export interface RecipeMatch {
 key:string; recipeId:string; revision:number; index:number; name:string; line:RecipeLine; allowed:boolean;
}
function replacement(line:RecipeLine,family:IngredientFamily,lineId:string):FamilyLine{
 return familyRecipeLine(family,{referenceIngredientId:line.ingredientId,lineId,groupId:line.groupId,quantity:line.quantity,unit:line.unit});
}
function canReplace(slot:FamilyLine,catalog:FamilyCatalog){
 const origin=slot.referenceIngredientId&&catalog.choices.get(slot.referenceIngredientId);
 if(!origin||!recipeUnitFactors(origin,catalog.preferences[origin.item.id]).has(slot.unit))return false;
 return familyOptions(slot,catalog).length>0;
}
export interface AuditMatch extends RecipeMatch {
 destinations:{id:string;name:string;allowed:boolean}[];
}
export function discoverRecipeMatches(cards:Recipe[], memberships:Map<string,IngredientFamily[]>,catalog:FamilyCatalog):AuditMatch[]{
 return cards.filter(recipe=>!recipe.deletedAt).flatMap(recipe=>recipe.lines.flatMap((line,index)=>{
  if(line.source==='family'||line.source==='batch')return [];
  const families=memberships.get(line.ingredientId);
  if(!families?.length)return [];
  const destinations=families.map(family=>({id:family.id,name:family.name,
   allowed:!isBuiltInRecipe(recipe)&&canReplace(replacement(line,family,line.lineId??String(index)),catalog)}));
  return [{key:JSON.stringify([recipe.id,line.lineId??index]),recipeId:recipe.id,revision:recipe.revision,
   index,name:recipe.name,line,allowed:destinations.some(d=>d.allowed),destinations}];
 }));
}
export function findRecipeMatches(cards:Recipe[],family:IngredientFamily,added:string[],catalog:FamilyCatalog){
 return discoverRecipeMatches(cards,new Map(added.map(id=>[id,[family]])),catalog);
}
export async function scanRecipeReferences(){
 return db.transaction('r',recipes,db.ingredientFamilies,db.ingredients,db.settings,async()=>{
  const [cards,families,items,settings]=await Promise.all([recipes.toArray(),db.ingredientFamilies.toArray(),
   db.ingredients.toArray(),db.settings.where('key').startsWith(ingredientPreferencePrefix).toArray()]);
  const catalog=familyCatalog(families,items,ingredientPreferenceRows(settings));
  const memberships=new Map<string,IngredientFamily[]>();
  for(const family of catalog.families)for(const id of family.memberIds){
   const list=memberships.get(id);
   if(list)list.push(family);else memberships.set(id,[family]);
  }
  return {catalog,matches:discoverRecipeMatches(cards,memberships,catalog)};
 });
}
export function replaceRecipeMatches(familyId:string,selected:RecipeMatch[]){
 return replaceSelectedReferences(selected.map(match=>({match,familyId})));
}
export async function replaceSelectedReferences(selected:{match:RecipeMatch;familyId:string;requiresUniqueFamily?:boolean}[]){
 return db.transaction('rw',recipes,db.ingredientFamilies,db.ingredients,db.settings,async()=>{
  const targets=selected.some(entry=>entry.requiresUniqueFamily)
   ?await db.ingredientFamilies.toArray()
   :await db.ingredientFamilies.bulkGet([...new Set(selected.map(entry=>entry.familyId))]);
  const prefs=ingredientPreferenceRows(await db.settings.where('key').startsWith(ingredientPreferencePrefix).toArray());
  const catalog=familyCatalog(targets.filter((f):f is IngredientFamily=>!!f),await db.ingredients.toArray(),prefs);
  const families=new Map(catalog.families.map(f=>[f.id,f]));
  const membershipCounts=new Map<string,number>();
  if(selected.some(entry=>entry.requiresUniqueFamily)){
   for(const family of catalog.families)for(const id of family.memberIds)membershipCounts.set(id,(membershipCounts.get(id)??0)+1);
  }
  const byRecipe=new Map<string,typeof selected>();
  for(const entry of selected){
   const group=byRecipe.get(entry.match.recipeId);
   if(group)group.push(entry);else byRecipe.set(entry.match.recipeId,[entry]);
  }
  for(const [id,entries] of byRecipe){
   const recipe=await recipes.get(id);
   if(!recipe||recipe.deletedAt||isBuiltInRecipe(recipe))throw Error('familyChanged');
   const lines=[...recipe.lines];
   for(const {match,familyId,requiresUniqueFamily} of entries){
    const line=lines[match.index],family=families.get(familyId);
    if(!family||recipe.revision!==match.revision||!line||line.source==='family'||line.source==='batch'||JSON.stringify(line)!==JSON.stringify(match.line)||!family.memberIds.includes(line.ingredientId))throw Error('familyChanged');
    if(requiresUniqueFamily&&membershipCounts.get(line.ingredientId)!==1)throw Error('familyChanged');
    const slot=replacement(line,family,line.lineId??newId());
    if(!canReplace(slot,catalog))throw Error('familyUnavailable');
    lines[match.index]=slot;
   }
   await recipes.put({...recipe,lines,revision:recipe.revision+1,updatedAt:new Date().toISOString()});
  }
 });
}
