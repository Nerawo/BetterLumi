import {db,type IngredientFamily} from './db';
import {saveFamily,familyCatalog} from './families';
import {recipes} from './domain';
import {ingredientPreferencePrefix,ingredientPreferenceRows} from './ingredient-preferences';
import {discoverRecipeMatches} from './family-recipe-replacement';

export interface MemberCreationOrigin {family:IngredientFamily; persisted:boolean}
export async function applyIngredientMemberships(id:string,changes:ReadonlyMap<string,boolean>,origin?:MemberCreationOrigin){
 const added:IngredientFamily[]=[];
 for(const [familyId,join] of changes){
  if(origin?.family.id===familyId&&!origin.persisted)continue;
  const family=await db.ingredientFamilies.get(familyId);
  if(!family||family.deletedAt||(origin?.family.id===familyId&&family.revision!==origin.family.revision))throw Error('familyChanged');
  if(family.memberIds.includes(id)===join)continue;
  const next={...family,memberIds:join?[...family.memberIds,id]:family.memberIds.filter(member=>member!==id),
   inUseIds:join?family.inUseIds:family.inUseIds.filter(member=>member!==id)};
  await saveFamily(next);
  if(join)added.push(next);
 }
 return added;
}
export async function ingredientReplacementOffer(id:string,added:IngredientFamily[]){
 if(!added.length)return;
 const catalog=familyCatalog(added,await db.ingredients.toArray(),ingredientPreferenceRows(await db.settings.where('key').startsWith(ingredientPreferencePrefix).toArray()));
 const matches=discoverRecipeMatches(await recipes.toArray(),new Map([[id,added]]),catalog);
 if(matches.length)return {catalog,matches,familyName:added.length===1?added[0].name:undefined};
}
