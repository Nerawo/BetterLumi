import 'fake-indexeddb/auto';
import {afterEach,expect,it} from 'vitest';
import {db,exportAll,restoreAll,recipes,stamp,type FamilyLine,type PantryItem,type RecipeLine} from './domain';
import {familyCatalog,familySnapshot,familyOptions,saveFamily,saveFamilyRecipe} from './families';
import {findRecipeMatches,replaceRecipeMatches,replaceSelectedReferences,scanRecipeReferences} from './family-recipe-replacement';
import {openCookingSession,saveCookingSession,updateRecipeFromCooking} from './cooking-session';
import {replaceCookingIngredient} from './cooking-journal';
import {effectiveCookingRecipe} from './cooking-effective';
import {ingredientPreferencePrefix} from './ingredient-preferences';
import {FoodStorage} from './food-storage';
afterEach(async()=>{for(const table of db.tables)await table.clear()});
async function fixture(){
 const items:PantryItem[]=['Slice','Bun','Thick','Milk'].map((name,i)=>({...stamp(),name,nameZh:'',brand:'',basis:'100g',referenceUnit:i===3?'mL':'g',servingGrams:null,calories:200,protein:10,carbs:20,fat:5}));
 const prefs=Object.fromEntries(items.map((item,i)=>{
  const name=i===1?'个':'片';
  return [item.id,{version:1 as const,preferred:name,archived:false,units:[{name,quantity:1,amount:[30,75,45,50][i],unit:item.referenceUnit!}]}];
 }));
 await db.ingredients.bulkPut(items);
 for(const [id,p] of Object.entries(prefs))await db.settings.put({key:ingredientPreferencePrefix+id,value:JSON.stringify(p)});
 const family={...stamp(),name:'Bread',alternateName:'',memberIds:items.map(i=>i.id),inUseIds:[]};
 await saveFamily(family);
 const line:FamilyLine={source:'family',lineId:'slot',name:'Bread',familyId:family.id,quantity:2,unit:'片',referenceIngredientId:items[0].id};
 const catalog=familyCatalog([family],items,prefs);
 return {items,line,family,catalog,member:(i:number)=>catalog.choices.get(items[i].id)!};
}
it('preserves counts, bridges only proven physical units, and keeps v6 snapshots through conversion loss',async()=>{
 const {items,line,catalog,member}=await fixture();
 expect(familySnapshot(line,member(2),catalog,'zh')).toMatchObject({quantity:2,unit:'片',nutrition:{calories:180}});
 const bun=familySnapshot(line,member(1),catalog,'zh');
 expect(bun).toMatchObject({quantity:0.8,unit:'个',nutrition:{calories:120}});
 expect(familySnapshot({...line,unit:'个'},member(1),catalog,'zh').quantity).toBe(2);
 expect(familyOptions({...line,referenceIngredientId:undefined},catalog)).not.toContain(member(1));
 expect(familyOptions({...line,unit:'g'},catalog)).not.toContain(member(3));
 expect(familyOptions({...line,unit:'mL'},catalog)).toEqual([member(3)]);
 expect(familyOptions({...line,unit:'unknown'},catalog)).toEqual([]);
 expect(familySnapshot({...line,unit:'g',quantity:60,referenceIngredientId:undefined},member(1),catalog,'en')).toMatchObject({quantity:0.8,unit:'个'});
 const byWeight={...catalog,preferences:{...catalog.preferences,[items[1].id]:{...catalog.preferences[items[1].id],preferred:'g'}}};
 expect(familySnapshot(line,member(1),byWeight,'en')).toMatchObject({quantity:60,unit:'g'});
 expect(familySnapshot({...line,unit:'个'},member(1),byWeight,'en')).toMatchObject({quantity:150,unit:'g'});
 const recipe={...stamp(),name:'Lunch',instructions:'',stickyNote:'',servings:1,lines:[line]};
 await expect(saveFamilyRecipe({...recipe,lines:[{...line,unit:'unknown'}]})).rejects.toThrow('familyUnavailable');
 await saveFamilyRecipe(recipe);
 const s=await openCookingSession(recipe);
 const selected=await saveCookingSession(s,replaceCookingIngredient(s,line.lineId,line,bun));
 const updated=await updateRecipeFromCooking(recipe,selected);
 expect(updated.recipe.lines).toEqual([line]);
 expect(effectiveCookingRecipe(updated.recipe,updated.session).lines[0]).toMatchObject(bun);
 await db.settings.delete(ingredientPreferencePrefix+items[0].id);
 await db.ingredientFamilies.update(line.familyId,{memberIds:[items[0].id],inUseIds:[]});
 const backup=await exportAll();expect(backup.version).toBe(23);
 await expect(restoreAll({...backup,version:22})).rejects.toThrow();
 await restoreAll(JSON.parse(JSON.stringify(backup)));
 const restored=await openCookingSession(updated.recipe);
 expect(restored.version).toBe(6);
 const selection=restored.ingredientChanges!.replacements![0];
 expect(selection.line).toMatchObject(line);
 expect(selection.member).toEqual(JSON.parse(JSON.stringify(bun)));
 expect(effectiveCookingRecipe(updated.recipe,restored).lines[0]).toMatchObject(bun);
});
it('preserves gram, volume and piece quantities on confirmation and ignores newly grouped non-recipe sources',async()=>{
 const {line,family,catalog,items}=await fixture();
 const lines:RecipeLine[]=[['g',50,0],['mL',120,3],['个',2,1]].map(([unit,quantity,i],index)=>({
  ingredientId:items[Number(i)].id,lineId:'line-'+index,name:items[Number(i)].name,quantity:Number(quantity),unit:String(unit),nutrition:{calories:10,protein:1,carbs:1,fat:1}
 }));
 const recipe={...stamp(),name:'Mixed',servings:1,instructions:'',stickyNote:'',lines:[...lines,line]};
 await recipes.put(recipe);
 const added=lines.map(l=>l.ingredientId);
 const stock={...lines[0],source:'batch' as const,sourceBatchId:items[0].id};
 expect(findRecipeMatches([{...recipe,lines:[line,stock]}],family,added,catalog)).toEqual([]);
 const matches=findRecipeMatches([recipe],family,added,catalog);
 await replaceRecipeMatches(family.id,matches);
 expect((await recipes.get(recipe.id))!.lines).toEqual([...lines.map(l=>({
  source:'family',name:family.name,lineId:l.lineId,familyId:family.id,referenceIngredientId:l.ingredientId,unit:l.unit,quantity:l.quantity,groupId:undefined
 })),line]);
});
it('replaces only confirmed direct rows, preserving repeated rows and rolling back a stale selection',async()=>{
 const {items,line,catalog,family}=await fixture();
 const direct:RecipeLine={ingredientId:items[0].id,lineId:'a',unit:'片',quantity:2,name:'Slice',nutrition:{calories:120,protein:6,carbs:12,fat:3}};
 const recipe={...stamp(),name:'Bread recipe',instructions:'',stickyNote:'',servings:1,lines:[direct,{...direct,lineId:'b',quantity:4},line,{...direct,lineId:'c',unit:'unknown'}]};
 const other={...recipe,...stamp()};await recipes.bulkPut([recipe,other]);
 const originalSession=await openCookingSession(recipe);
 await saveCookingSession(originalSession,{...originalSession,checked:['a']});
 const storage=new FoodStorage(),batchId=stamp().id,date='2026-11-27';
 await storage.makeBatch({id:batchId,operationId:stamp().id,name:'Bread portions',mode:'servings',totalServings:2,
  sourceRecipeId:recipe.id,preparedOn:date,ingredients:[{source:'pantry',line:direct}]});
 await storage.saveMeal({operationId:stamp().id,mealId:stamp().id,batchId,date,category:'dinner',portion:{quantity:1,unit:'serving'}});
 const before=(await exportAll()).tables;
 const matches=findRecipeMatches([recipe,other],family,[items[0].id],catalog);
 expect(matches.map(m=>m.allowed)).toEqual([true,true,false,true,true,false]);
 expect(findRecipeMatches([recipe],family,[],catalog)).toEqual([]);
 await expect(replaceRecipeMatches(family.id,[matches[0],{...matches[3],revision:0}])).rejects.toThrow();
 expect(await recipes.get(recipe.id)).toEqual(recipe);
 await replaceRecipeMatches(family.id,[matches[0]]);
 const changed=await recipes.get(recipe.id);
 expect(changed!.lines[0]).toMatchObject({source:'family',familyId:family.id,referenceIngredientId:items[0].id,quantity:2,unit:'片',lineId:'a'});
 expect(changed!.lines.slice(1)).toEqual(recipe.lines.slice(1));
 expect(await recipes.get(other.id)).toEqual(other);
 const after=(await exportAll()).tables;
 for(const key of Object.keys(before).filter(k=>k!=='recipeCards'))expect(after[key]).toEqual(before[key]);
});

it('audits only current direct lines and atomically rechecks destinations across families',async()=>{
 const {items,family,line}=await fixture();
 const second={...family,...stamp(),name:'Sandwiches',memberIds:[items[1].id]};
 await saveFamily(second);
 const direct:RecipeLine={lineId:'slice',ingredientId:items[0].id,name:'Slice',quantity:3.3,unit:'片',nutrition:{calories:20,protein:1,carbs:2,fat:1}};
 const bun={...direct,lineId:'bun',ingredientId:items[1].id,unit:'个'};
 const recipe={...stamp(),name:'Breakfast',instructions:'',stickyNote:'',servings:1,lines:[direct,line,bun,{...direct,lineId:'repeat'},{...direct,lineId:'bad',unit:'expired'}]};
 const other={...recipe,...stamp(),lines:[bun]};
 await recipes.bulkPut([recipe,other,{...recipe,...stamp(),deletedAt:new Date().toISOString()}]);
 const {matches}=await scanRecipeReferences();
 expect(matches).toHaveLength(5);
 const singles=matches.filter(m=>m.destinations.length===1);
 expect(singles.map(m=>m.allowed)).toEqual([true,true,false]);
 const first=singles[0],ambiguous=matches.find(m=>m.recipeId===other.id)!;
 expect(ambiguous.destinations.map(d=>d.id).sort()).toEqual([family.id,second.id].sort());
 const plan=[{match:ambiguous,familyId:second.id},{match:first,familyId:family.id,requiresUniqueFamily:true}];
 await db.ingredientFamilies.update(second.id,{memberIds:[items[1].id,items[0].id]});
 await expect(replaceSelectedReferences(plan)).rejects.toThrow('familyChanged');
 expect(await recipes.get(other.id)).toEqual(other);
 await db.ingredientFamilies.update(second.id,{memberIds:[items[1].id]});
 await replaceSelectedReferences(plan);
 expect((await recipes.get(recipe.id))!.lines[0]).toMatchObject({familyId:family.id,quantity:3.3,unit:'片',referenceIngredientId:items[0].id,lineId:'slice'});
 expect((await recipes.get(other.id))!.lines[0]).toMatchObject({familyId:second.id,referenceIngredientId:items[1].id});
 expect((await scanRecipeReferences()).matches.map(m=>m.line.lineId)).toEqual(['bun','repeat','bad']);
});
