import {test,expect,type Page} from '@playwright/test';
import {chooseSavedRecipe} from './recipe-picker-helper';
test.use({browserName:'webkit',channel:'',hasTouch:true,isMobile:true});
for(const width of [320,390])test('saved meal recipe adjustment offers real Family on add and replace '+width,async({page})=>{
 await page.setViewportSize({width,height:844});await page.goto('/today');await page.locator('#today-tab-food').click();
 const recipe=await seedBread(page);
 await page.locator('.meal-card .section-heading .primary').click();
 const meal=page.locator('.add-food-modal'),picker=page.locator('.ingredient-picker-modal'),rows=meal.locator('.recipe-line');
 await meal.locator('.source-tabs button').first().click();await chooseSavedRecipe(meal,recipe.id);await meal.locator('.meal-advanced > summary').click();
 await meal.locator('.ingredient-add-trigger').click();await picker.getByRole('searchbox').fill('面包');
 for(const id of ['veg1','veg2'])await expect(picker.locator('[data-ingredient-id='+id+']')).toBeVisible();
 const family=picker.locator('[data-family-option=bread]');await expect(family).toHaveText('面包Family');
 if(width===390)await picker.screenshot({path:'work/add-meal-family-evidence.png'});
 await picker.getByRole('tab',{name:'成员分类'}).click();await expect(family).toHaveCount(0);
 await picker.getByRole('tab',{name:'整组分类'}).click();await expect(family).toBeVisible();await picker.locator('.modal-head button').click();await expect(rows).toHaveCount(1);
 await meal.locator('.ingredient-add-trigger').click();await family.click();await expect(rows).toHaveCount(2);await expect(rows.last().locator('.draft-family-trigger')).toContainText('面包');
 const identity=rows.first().locator('.draft-ingredient-name strong'),touch={pointerType:'touch',pointerId:7,isPrimary:true,button:0,clientX:100,clientY:130};await identity.scrollIntoViewIfNeeded();await identity.dispatchEvent('pointerdown',touch);const confirmation=page.locator('.draft-confirmation');await expect(confirmation).toBeVisible();await identity.dispatchEvent('pointerup',touch);await confirmation.locator('.primary').tap();await family.click();
 await rows.first().locator('.draft-family-trigger').click();await rows.first().getByRole('button',{name:'面包片',exact:true}).click();
 await expect(rows.first().getByRole('spinbutton')).toHaveValue('2');
 await meal.locator('.ingredient-add-trigger').click();await picker.getByRole('searchbox').fill('面包块');await picker.locator('[data-ingredient-id=veg2]').click();await expect(rows.last()).toContainText('面包块');
 await rows.nth(1).locator('.draft-family-trigger').click();await rows.nth(1).getByRole('button',{name:'面包块',exact:true}).click();await expect(meal.locator('.nutrition-strip')).toContainText('300');
 await meal.locator('.add-food-footer button').first().click();await expect(meal).toHaveCount(0);
 expect(await page.evaluate(async id=>{const d=await import('/src/domain.ts');return [await d.recipes.get(id),await d.foodLogs.count()]},recipe.id)).toEqual([recipe,0]);
});

async function seedBread(page:Page){
 return page.evaluate(async()=>{
  const d=await import('/src/domain.ts'),n={calories:100,protein:5,carbs:10,fat:2};
  const names=['西兰花','面包片','面包块'];
  for(const [i,name] of names.entries())await d.db.ingredients.put({...d.stamp(),id:'veg'+i,name,nameZh:name,brand:'',basis:'100g',servingGrams:null,...n,tagIds:i===1?['member-tag']:[]});
  for(const [id,name] of [['member-tag','成员分类'],['family-tag','整组分类']])await d.db.table('ingredientTags').put({...d.stamp(),id,name,sortOrder:1});
  await d.db.settings.put({key:'familyTags:bread',value:'["family-tag"]'});
  await d.db.settings.put({key:'ingredientPreference:veg1',value:JSON.stringify({version:1,preferred:'片',archived:false,units:[{name:'片',quantity:1,amount:50,unit:'g'}]})});
  await d.db.ingredientFamilies.put({...d.stamp(),id:'bread',name:'面包',alternateName:'',memberIds:['veg1','veg2'],inUseIds:[]});
  const r={...d.stamp(),name:'测试餐食食谱',servings:1,instructions:'',stickyNote:'',lines:[{ingredientId:'veg0',lineId:'slot',name:'西兰花',quantity:100,unit:'g',nutrition:n}]};await d.recipes.put(r);return r;
 });
}

for(const width of [320,390])test('direct Pantry meal resolves Family to a concrete snapshot '+width,async({page})=>{
 await page.setViewportSize({width,height:844});
 await page.goto('/today');await page.locator('#today-tab-food').click();await seedBread(page);
 const meal=page.locator('.add-food-modal'),picker=page.locator('.ingredient-picker-modal');
 const open=async()=>{
  await page.locator('.meal-card .section-heading .primary').click();
  await meal.locator('.source-tabs button').nth(1).click();
  await meal.locator('.ingredient-pick-trigger').click();
 };
 const records=()=>page.evaluate(async()=>{
  const d=await import('/src/domain.ts');
  return {food:await d.foodLogs.toArray(),members:await d.db.ingredientFamilies.toArray(),items:await d.db.ingredients.toArray()};
 });
 const before=await records();
 await open();
 const family=picker.locator('[data-family-option=bread]'),member=picker.locator('[data-ingredient-id=veg1]');
 await expect(family).toHaveText('面包Family');
 await picker.getByRole('searchbox').fill('面包');
 await expect(family).toBeVisible();await expect(member).toBeVisible();
 await picker.getByRole('tab',{name:'成员分类'}).click();await expect(family).toHaveCount(0);
 await picker.getByRole('tab',{name:'整组分类'}).click();await family.click();
 await expect(member).toBeVisible();await expect(picker.locator('[data-ingredient-id=veg0]')).toHaveCount(0);
 await picker.locator('.modal-head button').click();
 await meal.locator('.ingredient-pick-trigger').click();await family.click();await member.click();
 await meal.locator('.add-food-footer button').first().click();await expect(meal).toHaveCount(0);
 expect(await records()).toEqual(before);
 await open();await family.click();await member.click();
 await expect(meal.locator('.meal-pantry-amount [data-unit]')).toHaveAttribute('data-unit','片');
 await meal.locator('.meal-pantry-amount input').first().fill('2');
 await expect(meal.locator('.nutrition-strip')).toContainText('100');
 await meal.locator('.add-food-footer .primary').click();await expect(meal).toHaveCount(0);
 expect((await records()).food).toMatchObject([{source:'pantry',sourceId:'veg1',name:'面包片',quantity:2,unit:'片',nutrition:{calories:100,protein:5,carbs:10,fat:2}}]);
 await page.goto('/pantry');await page.locator('.pantry-fab').tap();await page.locator('.family-create-action').tap();
 await page.locator('.family-add-member').tap();await expect(page.locator('[data-member-option=veg1]')).toBeVisible();
 await expect(picker.locator('[data-family-option]')).toHaveCount(0);
});
