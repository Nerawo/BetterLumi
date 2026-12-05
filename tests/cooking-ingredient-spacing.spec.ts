import {expect,test} from '@playwright/test';

test.use({browserName:'webkit',channel:'',isMobile:true,hasTouch:true});
for(const width of [320,390])test('Cooking ingredient row layout at '+width,async({page})=>{
 await page.setViewportSize({width,height:844});
 await page.goto('/recipes');await expect(page.locator('.recipe-fab')).toBeVisible();
 const id=await page.evaluate(async()=>{
  const {db,recipes,stamp}=await import('/src/domain.ts');
  await db.settings.put({key:'language',value:'zh'});
  const nutrition={calories:100,protein:2,carbs:20,fat:1};
  const lines=[['芹菜',1,'个'],['干意大利面',480,'g'],['牛肉末（生，85%瘦）',117.6,'g'],['面包片',3.3,'片'],['番茄泥',150,'g']] as const;
  await db.ingredients.bulkPut([...lines.map(([name])=>name),'鲜牛奶','全脂牛奶'].map(name=>({...stamp(),id:name,name,nameZh:'',brand:'',basis:'100g' as const,referenceUnit:name.includes('牛奶')?'mL' as const:'g' as const,servingGrams:null,...nutrition})));
  await db.ingredientFamilies.put({...stamp(),id:'milk',name:'牛奶',alternateName:'',memberIds:['鲜牛奶','全脂牛奶'],inUseIds:['鲜牛奶','全脂牛奶']});
  const recipe={...stamp(),name:'布局检查',servings:1,instructions:'准备食材。',stickyNote:'',lines:[
   ...lines.map(([name,quantity,unit])=>({lineId:name,ingredientId:name,name,quantity,unit,nutrition})),
   {source:'family' as const,lineId:'milk-row',familyId:'milk',name:'牛奶',quantity:120,unit:'mL'}]};
  await recipes.put(recipe);return recipe.id;
 });
 await page.goto('/recipes/'+id);await page.locator('.start-cooking').tap();
 const journal=page.locator('.cooking-mode'),rows=journal.locator('.journal-check-row');
 await expect(rows).toHaveCount(6);await page.evaluate(()=>document.fonts.ready);
 const checkbox=rows.first().getByRole('checkbox');
 for(const name of ['芹菜','番茄泥','牛肉末（生，85%瘦）','牛奶']){
  const row=journal.getByRole('group',{name,exact:true}),target=row.getByRole('checkbox');
  const geometry=()=>row.evaluate(el=>{
   const target=el.querySelector('input')!,name=el.querySelector('.journal-line-name')!;
   const anchor=el.querySelector('.journal-family-choice')?target:name.parentElement!;
   const circle=getComputedStyle(anchor,'::before'),mark=getComputedStyle(anchor,'::after');
   const rect=anchor.getBoundingClientRect(),first=name.getClientRects()[0];
   const centerX=rect.left+parseFloat(circle.left),centerY=rect.top+parseFloat(circle.top);
   return {geometry:{row:el.getBoundingClientRect().toJSON(),target:target.getBoundingClientRect().toJSON(),centerX,centerY},
    lineOffset:Math.abs(centerY-(first.top+first.height/2)),visible:mark.visibility,
    centered:circle.left===mark.left&&circle.top===mark.top&&circle.translate===mark.translate};
  });
  await expect(target).not.toBeChecked();
  const before=await geometry();
  await target.check();await expect(target).toBeChecked();
  const after=await geometry();
  expect(after.geometry).toEqual(before.geometry);
  expect(before.visible).toBe('hidden');expect(after.visible).toBe('visible');
  expect(after.centered).toBe(true);
  if(name!=='牛奶')expect(after.lineOffset).toBeLessThanOrEqual(3);
 }
 await expect(rows.last().locator('.journal-line-name')).toHaveText('牛奶');
 const metrics=await rows.evaluateAll(els=>els.map(el=>{
  const box=(selector:string)=>el.querySelector(selector)!.getBoundingClientRect();
  const row=el.getBoundingClientRect(),check=box('input[type=checkbox]'),name=box('.journal-line-name'),qty=box('.journal-quantity');
  return {height:row.height,start:name.left-el.closest('section')!.getBoundingClientRect().left,
   hit:[check.width,check.height],right:qty.right,inside:qty.right<=row.right+1&&check.left>=el.closest('section')!.getBoundingClientRect().left,
   width:qty.width,nameWidth:name.width};
 }));
 expect(metrics[0].height).toBe(44);
 expect(metrics[1].height).toBe(44);
 expect(metrics.every(m=>m.start<=47&&Math.abs(m.right-metrics[0].right)<1)).toBe(true);
 expect(metrics[2].height).toBeLessThanOrEqual(65);
 for(const [index,amount] of ['1','480','117.6','3.3','150','120'].entries()){
  await expect(rows.nth(index).locator('.journal-quantity-trigger')).toHaveText(amount);
 }
 expect(metrics.every(m=>m.inside&&m.hit.every(n=>n>=44))).toBe(true);
 expect(await journal.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
 const pasta=rows.nth(1);
 await pasta.locator('.journal-quantity-trigger').tap();
 const input=pasta.locator('.journal-quantity-edit input');
 await input.fill('400');await input.press('Enter');
 await expect(pasta.locator('.journal-quantity-trigger')).toHaveText('400');
 await pasta.locator('.journal-quantity-restore').tap();
 await expect(pasta.locator('.journal-quantity-trigger')).toHaveText('480');
 await expect(checkbox).toBeChecked();
});
