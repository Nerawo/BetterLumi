import 'fake-indexeddb/auto';
import {afterEach,expect,it} from 'vitest';
import {db,stamp,recipes,type PantryItem} from './domain';
import {applyIngredientMemberships,ingredientReplacementOffer} from './ingredient-family-membership';
import {scanRecipeReferences} from './family-recipe-replacement';
import {saveFamily} from './families';
afterEach(async()=>{for(const table of db.tables)await table.clear()});
const milk:PantryItem={...stamp(),id:'milk',name:'Milk',brand:'',nameZh:'',basis:'100g',servingGrams:null,calories:50,protein:3,carbs:4,fat:2};
async function family(id:string){
 await saveFamily({...stamp(),id,name:id,alternateName:'',memberIds:[],inUseIds:[]});
 return (await db.ingredientFamilies.get(id))!;
}
function create(ids:string[]){
 return db.transaction('rw',[db.ingredients,db.ingredientFamilies,db.settings,db.table('ingredientTags')],async()=>{
  await db.ingredients.add(milk);
  return applyIngredientMemberships(milk.id,new Map(ids.map(id=>[id,true])));
 });
}
it.each([[],['A'],['A','B']].map(ids=>({ids})))('creates an ingredient with the selected memberships $ids',async({ids})=>{
 await family('A');await family('B');
 const added=await create(ids);expect(added.map(f=>f.id)).toEqual(ids);
 expect(await db.ingredients.get('milk')).toEqual(milk);
 expect((await db.ingredientFamilies.toArray()).filter(f=>f.memberIds.includes('milk')).map(f=>f.id)).toEqual(ids);
 expect(await ingredientReplacementOffer('milk',added)).toBeUndefined();
});
it('rolls back the ingredient and partial family saves on a stale destination',async()=>{
 await family('A');
 await expect(create(['A','missing'])).rejects.toThrow('familyChanged');
 expect(await db.ingredients.count()).toBe(0);expect((await db.ingredientFamilies.get('A'))!.memberIds).toEqual([]);
});
it('discovers only new destinations and preserves recipe and history on decline and removal',async()=>{
 await family('A');await family('B');await create(['A']);
 const recipe={...stamp(),name:'Breakfast',instructions:'',stickyNote:'',servings:1,lines:[{ingredientId:'milk',name:'Milk',unit:'g',quantity:100,nutrition:{calories:50,protein:3,carbs:4,fat:2}}]};
 await recipes.put(recipe);
 await db.settings.put({key:'cooking-session:v1:test',value:'historical'});
 const before=await Promise.all(db.tables.filter(t=>t.name!=='ingredientFamilies').map(t=>t.toArray()));
 const added=await applyIngredientMemberships('milk',new Map([['A',true],['B',true]]));
 const offer=await ingredientReplacementOffer('milk',added);
 expect(offer!.matches[0].destinations.map(d=>d.id)).toEqual(['B']);
 expect((await scanRecipeReferences()).matches[0].destinations.map(d=>d.id)).toEqual(['A','B']);
 await db.ingredientFamilies.update('A',{inUseIds:['milk']});
 await applyIngredientMemberships('milk',new Map([['A',false]]));
 expect(await db.ingredientFamilies.get('A')).toMatchObject({memberIds:[],inUseIds:[]});
 expect(await Promise.all(db.tables.filter(t=>t.name!=='ingredientFamilies').map(t=>t.toArray()))).toEqual(before);
});
