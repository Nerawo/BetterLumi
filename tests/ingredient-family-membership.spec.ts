import {test,expect} from '@playwright/test';
test.use({browserName:'webkit',channel:'',isMobile:true,hasTouch:true});
for(const width of [320,390])test('two-way Family membership at '+width,async({page})=>{
 await page.setViewportSize({width,height:760});
 await page.goto('/pantry');await expect(page.locator('.pantry-fab')).toBeVisible();
 const long='Baking ingredients and breakfast favorites';
 await page.evaluate(async name=>{
  const d=await import('/src/domain.ts');
  await d.db.settings.put({key:'language',value:'en'});
  const base={...d.stamp(),id:'milk',name:'Test milk',nameZh:'',brand:'',basis:'100g' as const,servingGrams:null,calories:50,protein:3,carbs:4,fat:2};
  await d.db.ingredients.put(base);
  await d.db.ingredientFamilies.bulkPut(['Dairy',name].map((name,i)=>({...d.stamp(),id:'f'+i,name,alternateName:i?'bakery':'',memberIds:[],inUseIds:[]})));
  await d.recipes.put({...d.stamp(),name:'Toast',instructions:'',stickyNote:'',servings:1,lines:[{ingredientId:'milk',name:'Test milk',quantity:50,unit:'g',nutrition:{calories:25,protein:1.5,carbs:2,fat:1}}]});
 },long);
 await page.reload();
 const form=page.locator('.pantry-editor-modal'),pick=page.locator('.ingredient-family-picker'),members=page.locator('.family-member-picker'),editor=page.locator('.family-editor');
 const family=page.locator('.pantry-family').filter({hasText:'Dairy'});
 await family.locator('.family-action-trigger').tap();await family.getByRole('menuitem').tap();await editor.locator('.family-add-member').tap();
 await members.getByRole('searchbox').fill('Test milk');await members.locator('[data-member-option=milk]').tap();
 await members.locator('.ingredient-create-trigger').tap();await form.locator('[name=name]').fill('Cancelled milk');
 await form.locator('.form-actions button').first().tap();await expect(members.locator('[data-member-option=milk]')).toHaveAttribute('aria-pressed','true');
 await members.locator('.ingredient-create-trigger').tap();await expect(form.locator('.ingredient-membership-field')).toContainText('Dairy');
 await form.locator('[name=name]').fill('New milk');await form.locator('[name=name]').press('Enter');
 await form.locator('.join-family').tap();await pick.getByRole('searchbox').fill('bakery');await pick.getByRole('checkbox',{name:long}).check();await pick.locator('.primary').tap();
 await expect(form.locator('.ingredient-membership-field')).toContainText(long);
 expect(await form.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
 await form.locator('.form-actions .primary').tap();
 await expect(members.locator('[data-member-option=milk]')).toHaveAttribute('aria-pressed','true');
 await expect(members.locator('.member-option').filter({hasText:'New milk'})).toHaveAttribute('aria-pressed','true');
 const state=()=>page.evaluate(async()=>{
  const d=await import('/src/domain.ts');
  return {items:(await d.db.ingredients.toArray()).map(i=>({id:i.id,name:i.name})),groups:(await d.db.ingredientFamilies.toArray()).map(f=>f.memberIds)};
 });
 const initial=await state(),id=initial.items.find(i=>i.name==='New milk')!.id;
 expect(initial.items.some(i=>i.name==='Cancelled milk')).toBe(false);
 expect(initial.groups).toEqual([[id],[id]]);
 await members.locator('.member-picker-footer .primary').tap();await editor.locator('.recipe-editor-footer .primary').tap();
 await page.getByRole('button',{name:'Not now'}).tap();
 await page.locator('.search input').first().fill('Test milk');await page.locator('.ingredient-name').filter({hasText:'Test milk'}).first().tap();
 await expect(form.locator('.ingredient-membership-field')).toContainText('Dairy');
 await form.locator('.join-family').tap();await pick.getByRole('checkbox',{name:long}).check();await pick.locator('.primary').tap();
 await form.locator('.form-actions .primary').tap();await expect(page.getByRole('dialog',{name:'Update existing recipes'})).toBeVisible();await page.getByRole('button',{name:'Not now'}).tap();
 expect((await state()).groups).toEqual([[id,'milk'],[id,'milk']]);
 for(const save of [false,true]){
  await page.locator('.ingredient-name').filter({hasText:'Test milk'}).first().tap();
  await form.getByRole('button',{name:'Remove · Dairy'}).tap();
  await form.locator(save?'.form-actions .primary':'.form-actions button:first-child').tap();
  await expect(form).toHaveCount(0);
  expect((await state()).groups[0].includes('milk')).toBe(!save);
 }
});
