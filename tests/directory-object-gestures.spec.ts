import {expect,test,type Locator,type Page} from '@playwright/test';

test.use({browserName:'webkit',channel:'',isMobile:true,hasTouch:true});

async function seed(page:Page){
 await page.goto('/recipes');
 await expect(page.locator('.recipe-fab')).toBeVisible();
 await page.evaluate(async()=>{
  const {db,recipes,stamp,localDate}=await import('/src/domain.ts');
  const {FoodStorage}=await import('/src/food-storage.ts');
  await db.settings.put({key:'language',value:'en'});
  const nutrition={calories:100,protein:3,carbs:2,fat:1};
  await db.ingredients.put({...stamp(),id:'milk',name:'Test milk',nameZh:'Milky',aliases:['Milky'],brand:'Test brand',basis:'100g',servingGrams:null,...nutrition});
  await db.settings.put({key:'ingredientPreference:milk',value:JSON.stringify({version:1,units:[{name:'cup',quantity:1,amount:100,unit:'g'}],preferred:'cup',archived:false})});
  await db.ingredientFamilies.bulkPut(['Dairy','Drinks'].map(name=>({...stamp(),id:name,name,alternateName:'',memberIds:['milk'],inUseIds:['milk']})));
  const concrete={lineId:'concrete',groupId:'main',ingredientId:'milk',name:'Test milk',quantity:120,unit:'g',nutrition};
  const family={source:'family' as const,lineId:'family',groupId:'main',familyId:'Dairy',referenceIngredientId:'milk',name:'Dairy',quantity:2,unit:'cup'};
  await recipes.bulkPut(['Apple test','Banana test'].map(name=>({...stamp(),id:name,name,servings:6,lines:[concrete,family],ingredientGroups:[{id:'main',name:'Base'}],instructions:'Stir once.',stickyNote:'A note'})));
  await new FoodStorage().registerStock({operationId:'stock',id:'stock',ingredientId:'milk',grams:300,date:localDate()});
 });
 await page.reload();
}

async function gesture(row:Locator,kind:'hold'|'swipe'|'vertical'|'cancel'){
 const target=row.locator('.ingredient-primary, .recipe-body h3 a').first();
 await target.scrollIntoViewIfNeeded();
 const point={pointerId:9,pointerType:'touch',isPrimary:true,button:0,clientX:175,clientY:100};
 await target.dispatchEvent('pointerdown',point);
 if(kind==='hold'){
  await expect(row).not.toHaveAttribute('data-gesture','hold');
 }else if(kind==='cancel'){
  await target.dispatchEvent('pointercancel',point);
 }else{
  await target.dispatchEvent('pointermove',{...point,clientX:kind==='swipe'?110:173,clientY:kind==='vertical'?155:101});
  if(kind==='swipe'){
   await target.dispatchEvent('lostpointercapture',point);
   await target.dispatchEvent('pointermove',{...point,clientX:95});
  }
  await target.dispatchEvent('pointerup',{...point,clientX:kind==='swipe'?110:173,clientY:kind==='vertical'?155:101});
 }
}

async function confirmCopy(row:Locator,cancel=false){
 await gesture(row,'hold');
 const dialog=row.page().locator('.draft-confirmation');
 await expect(dialog).toContainText('Create a copy?');
 await expect(row.page().locator('.recipe-editor-modal,.pantry-editor-modal')).toHaveCount(0);
 await dialog.locator(cancel?'.secondary':'.primary').tap();
 await expect(dialog).toHaveCount(0);
}

const records=(page:Page)=>page.evaluate(async()=>{
 const {db,recipes}=await import('/src/domain.ts');
 return {recipes:await recipes.toArray(),ingredients:await db.ingredients.toArray(),families:await db.ingredientFamilies.toArray(),
  settings:await db.settings.toArray(),transactions:await db.inventoryTransactions.toArray()};
});

for(const width of [320,390]){
 test('Recipe row manages independent template copies and confirmed deletion at '+width,async({page})=>{
  await page.setViewportSize({width,height:844});await seed(page);
  const original=(await records(page)).recipes.find(r=>r.id==='Apple test')!;
  const row=page.locator('.directory-object-row').filter({has:page.getByRole('link',{name:'Apple test',exact:true})});
  const other=page.locator('.directory-object-row').filter({has:page.getByRole('link',{name:'Banana test',exact:true})});
  const editor=page.locator('.recipe-editor-modal'),detail=page.locator('.recipe-detail-modal');
  await row.getByRole('link',{name:'Apple test',exact:true}).tap();
  await expect(detail.locator('.recipe-edit-trigger')).toBeVisible();
  await detail.locator('.modal-head button').tap();
  for(const kind of ['vertical','cancel'] as const){
   await gesture(row,kind);
   await expect(row).not.toHaveAttribute('data-revealed','true');
  }
  const beforeCancel=await records(page);
  await confirmCopy(row,true);
  await confirmCopy(row);
  await expect(editor.locator('[name=name]')).toHaveValue('Apple test - Copy');
  await expect(editor.locator('[name=servings]')).toHaveValue('6');
  await editor.locator('.modal-head button').tap();
  expect(await records(page)).toEqual(beforeCancel);
  await confirmCopy(row);
  await editor.locator('[name=name]').fill('Apple test');
  await editor.locator('.recipe-editor-footer .primary').tap();
  await expect(editor).toHaveCount(0);
  const saved=await records(page),copy=saved.recipes.find(r=>r.name==='Apple test'&&r.id!==original.id)!;
  expect(copy).toMatchObject({lines:original.lines,instructions:'Stir once.',ingredientGroups:original.ingredientGroups});
  expect(saved.recipes.find(r=>r.id===original.id)).toEqual(original);
  expect(saved.settings).toEqual(beforeCancel.settings);
  expect(saved.transactions).toEqual(beforeCancel.transactions);
  await page.goto('/recipes/'+copy.id);
  await detail.locator('.start-cooking').tap();
  await expect(page.getByText('[Full recipe makes 6 servings]',{exact:true})).toHaveCount(1);
  await page.goto('/recipes');
  await gesture(other,'swipe');
  await expect(other).toHaveAttribute('data-revealed','true');
  const target=page.locator('.directory-object-row').filter({has:page.locator('a[href$="'+copy.id+'"]')});
  await gesture(target,'swipe');
  await expect(other).not.toHaveAttribute('data-revealed','true');
  await expect(target).toHaveAttribute('data-revealed','true');
  expect((await records(page)).recipes.find(r=>r.id===copy.id)?.deletedAt).toBeNull();
  await target.locator('.object-delete').tap();
  await page.locator('.delete-confirmation-modal .delete-destructive').tap();
  await expect(target).toHaveCount(0);
  expect((await records(page)).recipes.find(r=>r.id===original.id)).toEqual(original);
 });

 test('Ingredient row copies editable family memberships and respects stock protection at '+width,async({page})=>{
  await page.setViewportSize({width,height:844});await seed(page);await page.goto('/pantry');
  const family=page.locator('.pantry-family').filter({has:page.getByRole('button',{name:'Dairy',exact:true})});
  await family.locator('.family-heading').tap();
  const row=family.locator('.directory-object-row').filter({has:page.locator('[data-user-food-id=milk]')});
  const editor=page.locator('.pantry-editor-modal');
  await row.locator('.ingredient-name').tap();
  await expect(editor.locator('[name=name]')).toHaveValue('Test milk');
  await editor.locator('.modal-head button').tap();
  await gesture(row,'vertical');
  const before=await records(page);
  await confirmCopy(row,true);
  await confirmCopy(row);
  await expect(editor.locator('[name=name]')).toHaveValue('Test milk - Copy');
  await expect(editor.locator('.ingredient-membership-chips button')).toHaveCount(2);
  await expect(editor.locator('[name=brand]')).toHaveValue('Test brand');
  await editor.locator('.modal-head button').tap();
  expect(await records(page)).toEqual(before);
  await confirmCopy(row);
  await editor.getByRole('button',{name:'Remove · Drinks'}).tap();
  await editor.locator('.form-actions .primary').tap();
  await expect(editor).toHaveCount(0);
  const after=await records(page),copy=after.ingredients.find(i=>i.id!=='milk')!;
  expect(copy).toMatchObject({name:'Test milk - Copy',brand:'Test brand',calories:100,aliases:['Milky']});
  expect(after.families.find(f=>f.id==='Dairy')?.memberIds).toEqual(['milk',copy.id]);
  expect(after.families.find(f=>f.id==='Drinks')?.memberIds).toEqual(['milk']);
  expect(after.settings.find(s=>s.key==='ingredientPreference:'+copy.id)?.value).toBe(before.settings.find(s=>s.key==='ingredientPreference:milk')?.value);
  expect(after.recipes).toEqual(before.recipes);
  expect(after.transactions).toEqual(before.transactions);
  expect(await page.locator('main').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  await gesture(row,'swipe');
  await expect(row).toHaveAttribute('data-revealed','true');
  await expect(row.locator('.object-delete')).toHaveCSS('width','78px');
  await row.locator('.object-delete').tap();
  const dialog=page.locator('.delete-confirmation-modal');
  await dialog.locator('.delete-destructive').tap();
  await expect(dialog.getByRole('alert')).toBeVisible();
  expect(await records(page)).toEqual(after);
 });
}
