import {test,expect,type Page} from '@playwright/test';
test.use({browserName:'webkit',channel:'',isMobile:true,hasTouch:true});
async function seed(page:Page,width:number,recipeCount=24){
 await page.setViewportSize({width,height:740});
 await page.goto('/pantry');await expect(page.locator('.pantry-fab')).toBeVisible();
 await page.evaluate(async count=>{
  const d=await import('/src/domain.ts');
  await d.db.settings.put({key:'language',value:'en'});
  for(const [id,name,unit,amount] of [['slice','Sliced bread','片',30],['bun','Hamburger Bun','个',75]] as const){
   await d.db.ingredients.put({...d.stamp(),id,name,brand:'',nameZh:'',basis:'100g',servingGrams:null,calories:200,protein:10,carbs:20,fat:5});
   await d.db.settings.put({key:'ingredientPreference:'+id,value:JSON.stringify({version:1,preferred:unit,units:[{name:unit,quantity:1,amount,unit:'g'}],archived:false})});
  }
  await d.db.ingredientFamilies.put({...d.stamp(),id:'bread',name:'Bread Family',alternateName:'',memberIds:['bun'],inUseIds:['bun']});
  for(let i=0;i<count;i++)await d.recipes.put({...d.stamp(),id:'bread-'+i,name:'Toast '+i,instructions:'',stickyNote:'',servings:1,lines:[{lineId:'slot',ingredientId:'slice',name:'Sliced bread',unit:'片',quantity:2,nutrition:{calories:120,protein:6,carbs:12,fat:3}}]});
 },recipeCount);
 await page.reload();
}
for(const width of [320,375,390,430])test('group bread and record the actual packed bun at '+width,async({page})=>{
 await seed(page,width);
 const family=page.locator('.pantry-family').filter({hasText:'Bread Family'});
 await family.locator('.family-action-trigger').tap();await family.getByRole('menuitem').tap();
 const editor=page.locator('.family-editor');
 await editor.locator('.family-add-member').tap();
 const picker=page.locator('.family-member-picker');
 await picker.getByRole('searchbox').fill('Sliced bread');await picker.locator('[data-member-option=slice]').tap();await picker.locator('.member-picker-footer .primary').tap();
 await editor.locator('.recipe-editor-footer .primary').tap();
 const dialog=page.getByRole('dialog',{name:'Update existing recipes'});
 await expect(dialog.getByRole('checkbox')).toHaveCount(24);
 const scroll=dialog.locator('.recipe-editor-scroll');
 expect(await scroll.evaluate(el=>el.scrollHeight>el.clientHeight)).toBe(true);
 await dialog.getByRole('button',{name:'Deselect all'}).tap();await expect(dialog.locator('.primary')).toBeDisabled();
 await dialog.getByRole('button',{name:'Select all',exact:true}).tap();
 await dialog.locator('.family-recipe-match').filter({hasText:'Toast 23'}).tap();
 await expect(dialog.locator('.primary')).toBeInViewport();await dialog.locator('.primary').tap();await expect(dialog).toHaveCount(0);
 await page.goto('/recipes/bread-0');await page.locator('.journal-add-meal').tap();
 const meal=page.locator('.add-food-modal'),amount=meal.getByRole('spinbutton',{name:/Hamburger Bun/});
 await expect(amount).toHaveValue('0.8');await amount.fill('1');await amount.press('Enter');
 if(width===390){
  await meal.locator('.meal-start-cooking').tap();
  const journal=page.locator('.cooking-mode');
  await expect(journal.locator('.journal-family-choice .journal-line-name')).toHaveText('Bread Family');
  await expect(journal.locator('.journal-quantity-trigger')).toHaveText('1');
  const state=await page.evaluate(async()=>JSON.parse((await (await import('/src/domain.ts')).db.settings.get('cooking-session:v1:bread-0'))!.value));
  expect(state.version).toBe(6);
  expect(state.ingredientChanges.replacements[0].line).toMatchObject({familyId:'bread',quantity:2,unit:'片'});
  expect(state.ingredientChanges.replacements[0].member).toMatchObject({ingredientId:'bun',quantity:1,unit:'个'});
  await journal.locator('[data-confirm-preparation]').tap();await expect(journal).toHaveCount(0);
  await expect(amount).toHaveValue('1');
 }
 await meal.locator('.add-food-footer .primary').tap();await expect(meal).toHaveCount(0);
 const saved=await page.evaluate(async()=>{const d=await import('/src/domain.ts');return {meal:(await d.foodLogs.toArray())[0],recipe:await d.recipes.get('bread-0'),other:await d.recipes.get('bread-23')}});
 expect(saved.meal.lines[0]).toMatchObject({ingredientId:'bun',quantity:1,unit:'个',nutrition:{calories:150}});
 expect(saved.recipe!.lines[0]).toMatchObject({source:'family',referenceIngredientId:'slice',quantity:2,unit:'片'});
 expect(saved.other!.lines[0].ingredientId).toBe('slice');
});

test('creating a Family and declining replacements keeps the membership and original recipes',async({page})=>{
 await seed(page,390);
 await page.locator('.pantry-fab').tap();
 await page.locator('.family-create-action').tap();
 const editor=page.locator('.family-editor');
 await editor.locator('[name=familyName]').fill('Toast breads');
 await editor.locator('.family-add-member').tap();
 const picker=page.locator('.family-member-picker');
 await picker.getByRole('searchbox').fill('Sliced bread');
 await picker.locator('[data-member-option=slice]').tap();
 await picker.locator('.member-picker-footer .primary').tap();
 await editor.locator('.recipe-editor-footer .primary').tap();
 const prompt=page.getByRole('dialog',{name:'Update existing recipes'});
 await expect(prompt.getByRole('checkbox')).toHaveCount(24);
 await prompt.getByRole('button',{name:'Not now'}).tap();
 const result=await page.evaluate(async()=>{
  const d=await import('/src/domain.ts');
  return {family:(await d.db.ingredientFamilies.toArray()).find(f=>f.name==='Toast breads'),lines:(await d.recipes.get('bread-0'))!.lines};
 });
 expect(result.family!.memberIds).toEqual(['slice']);
 expect(result.lines[0]).toMatchObject({ingredientId:'slice',quantity:2,unit:'片'});
});

test('a missing conversion asks for a new concrete amount and freezes the confirmed meal',async({page})=>{
 await seed(page,320);
 await page.evaluate(async()=>{
  const d=await import('/src/domain.ts');
  await d.recipes.update('bread-0',{lines:[{source:'family',lineId:'slot',familyId:'bread',name:'Bread Family',quantity:2,unit:'片'}]});
 });
 await page.goto('/recipes/bread-0');
 await page.locator('.journal-add-meal').tap();
 const meal=page.locator('.add-food-modal');
 await meal.locator('.draft-family-trigger').tap();
 await meal.getByRole('button',{name:'Hamburger Bun',exact:true}).tap();
 const amount=meal.getByRole('spinbutton',{name:'Confirm actual amount'});
 await expect(amount).toHaveValue('');
 await meal.locator('.add-food-footer .primary').tap();
 await expect(meal).toBeVisible();
 await amount.fill('1.5');
 await meal.getByRole('button',{name:'Use amount'}).tap();
 await meal.locator('.add-food-footer .primary').tap();
 await expect(meal).toHaveCount(0);
 const {before,after}=await page.evaluate(async()=>{
  const d=await import('/src/domain.ts'),before=(await d.foodLogs.toArray())[0];
  await d.db.ingredientFamilies.update('bread',{memberIds:['slice'],inUseIds:['slice']});
  await d.db.ingredients.update('bun',{calories:999});
  return {before,after:await d.foodLogs.get(before.id)};
 });
 expect(after).toEqual(before);
 expect(after!.lines[0]).toMatchObject({ingredientId:'bun',quantity:1.5,unit:'个',nutrition:{calories:225}});
});

test('Cooking restores the Family and frozen bun amount after Backup 23 and later Pantry changes',async({page})=>{
 await seed(page,390);
 await page.evaluate(async()=>{
  const d=await import('/src/domain.ts');
  await d.db.ingredientFamilies.update('bread',{memberIds:['slice','bun']});
  await d.recipes.update('bread-0',{lines:[{source:'family',lineId:'slot',familyId:'bread',name:'Bread Family',quantity:2,unit:'片',referenceIngredientId:'slice'}]});
 });
 await page.goto('/recipes/bread-0');
 const start=page.locator('.start-cooking'),journal=page.locator('.cooking-mode');
 await start.tap();
 const row=journal.locator('[data-line-id=slot]');
 await expect(row.locator('.journal-line-name')).toHaveText('Bread Family');
 await expect(row.locator('.journal-quantity-trigger')).toHaveText('0.8');
 await row.getByRole('checkbox').check();
 await row.locator('.journal-quantity-trigger').tap();
 const input=row.locator('.journal-quantity-edit input');await input.fill('1');await input.press('Enter');
 await expect(journal.locator('.recipe-nutrition-strip')).toContainText('150');
 await journal.locator('.modal-head button').tap();
 await page.evaluate(async()=>{
  const d=await import('/src/domain.ts');
  await d.db.ingredientFamilies.update('bread',{memberIds:['slice'],inUseIds:['slice']});
  await d.db.ingredients.update('bun',{calories:999});
  await d.db.settings.delete('ingredientPreference:slice');
  await d.restoreAll(JSON.parse(JSON.stringify(await d.exportAll())));
 });
 await page.reload();await start.tap();
 await expect(row.locator('.journal-line-name')).toHaveText('Bread Family');
 await expect(row.getByRole('checkbox')).toBeChecked();
 await expect(row.locator('.journal-quantity-trigger')).toHaveText('1');
 await expect(journal.locator('.recipe-nutrition-strip')).toContainText('150');
 await journal.locator('.journal-footer .primary').tap();
 const meal=page.locator('.add-food-modal');await meal.locator('.add-food-footer .primary').tap();await expect(meal).toHaveCount(0);
 const log=await page.evaluate(async()=>(await (await import('/src/domain.ts')).foodLogs.toArray())[0]);
 expect(log.lines[0]).toMatchObject({ingredientId:'bun',quantity:1,unit:'个',nutrition:{calories:150,protein:7.5,carbs:15,fat:3.75}});
});

for(const count of [0,1])test('new membership with '+count+' direct recipes and no reliable conversion',async({page})=>{
 await seed(page,375,count);
 if(count)await page.evaluate(async()=>{
  const d=await import('/src/domain.ts'),recipe=(await d.recipes.get('bread-0'))!;
  await d.recipes.update(recipe.id,{lines:recipe.lines.map(line=>({...line,unit:'retired-unit'}))});
 });
 const row=page.locator('.pantry-family').filter({hasText:'Bread Family'});
 await row.locator('.family-action-trigger').tap();await row.getByRole('menuitem').tap();
 const editor=page.locator('.family-editor');
 await editor.locator('.family-add-member').tap();
 const picker=page.locator('.family-member-picker');await picker.getByRole('searchbox').fill('Sliced bread');
 await picker.locator('[data-member-option=slice]').tap();await picker.locator('.member-picker-footer .primary').tap();
 await editor.locator('.recipe-editor-footer .primary').tap();await expect(editor).toHaveCount(0);
 const prompt=page.getByRole('dialog',{name:'Update existing recipes'});
 if(count){
  await expect(prompt.getByRole('checkbox')).toHaveCount(1);
  await expect(prompt.getByRole('checkbox')).toBeDisabled();
  await expect(prompt.getByText('Review unit')).toBeVisible();
  await expect(prompt.getByRole('button',{name:'Replace 0 recipes'})).toBeDisabled();
  await prompt.getByRole('button',{name:'Not now'}).tap();
  expect(await page.evaluate(async()=>(await (await import('/src/domain.ts')).recipes.get('bread-0'))!.lines[0])).toMatchObject({ingredientId:'slice',unit:'retired-unit',quantity:2});
 }
 await expect(prompt).toHaveCount(0);
 expect(await page.evaluate(async()=>(await (await import('/src/domain.ts')).db.ingredientFamilies.get('bread'))!.memberIds)).toContain('slice');
});

for(const [count,width] of [[1,320],[2,390],[24,390]] as const)test('compact replacement dialog with '+count+' recipes at '+width,async({page})=>{
 await seed(page,width,count);
 await page.evaluate(async count=>{
  const d=await import('/src/domain.ts');
  await d.db.settings.put({key:'language',value:'zh'});
  await d.db.ingredientFamilies.update('bread',{name:'早餐用的手工全麦面包与其他分装切片'});
  const recipe=(await d.recipes.get('bread-0'))!;
  const first={...recipe.lines[0],name:'手工全麦切片面包',quantity:3.3};
  await d.recipes.update(recipe.id,{name:'隔夜发酵的早餐三明治配自制果酱和烤苹果',lines:count===1?[first]:[first,{...first,lineId:'another',quantity:2}]});
 },count);
 await page.reload();
 await page.locator('[data-family-id=bread] .family-action-trigger').tap();
 await page.getByRole('menuitem').tap();
 const editor=page.locator('.family-editor');
 await editor.locator('.family-add-member').tap();
 const picker=page.locator('.family-member-picker');
 await picker.getByRole('searchbox').fill('Sliced bread');
 await picker.locator('[data-member-option=slice]').tap();
 await picker.locator('.member-picker-footer .primary').tap();
 await editor.locator('.recipe-editor-footer .primary').tap();
 const dialog=page.getByRole('dialog',{name:'更新现有食谱'});
 const rows=dialog.getByRole('checkbox'),list=dialog.locator('.family-replace-list');
 const total=count===1?1:count+1;
 await expect(rows).toHaveCount(total);
 await expect(dialog.getByRole('status')).toHaveText('已选择 '+total+' / '+total);
 await expect(dialog.getByRole('button',{name:'替换 '+count+' 个食谱'})).toBeEnabled();
 await expect(dialog.getByRole('button',{name:'全选',exact:true})).toBeDisabled();
 await expect(dialog.getByText('3.3 片')).toBeVisible();
 expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
 const screenshot=async(name:string)=>{
  await page.evaluate(()=>document.fonts.ready.then(()=>true));
  await dialog.screenshot({path:'work/family-replace-ui/'+name+'.png',scale:'css'});
 };
 if(count===2){
  await screenshot('390-all');
  await rows.nth(2).uncheck();
  await expect(dialog.getByRole('status')).toHaveText('已选择 2 / 3');
  await expect(dialog.getByRole('button',{name:'替换 1 个食谱'})).toBeEnabled();
  await screenshot('390-partial');
  await dialog.getByRole('button',{name:'取消全选'}).tap();
  await expect(dialog.getByRole('button',{name:'替换 0 个食谱'})).toBeDisabled();
  await expect(dialog.getByRole('button',{name:'取消全选'})).toBeDisabled();
  await screenshot('390-zero');
 }
 if(count===24){
  await list.evaluate(el=>{el.scrollTop=el.scrollHeight});
  await expect.poll(()=>list.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
  await expect(rows.last()).toBeInViewport();
  await expect(dialog.getByRole('heading')).toBeInViewport();
  await expect(dialog.locator('.primary')).toBeInViewport();
  await screenshot('390-scrolled');
 }
});

for(const width of [320,375,390,430])test('on-demand global Family audit at '+width,async({page})=>{
 await seed(page,width,1);
 await page.evaluate(async()=>{await (await import('/src/domain.ts')).db.settings.put({key:'language',value:'zh'})});
 await page.goto('/more');
 const action=page.getByRole('button',{name:'检查食谱 Family 引用'}),dialog=page.getByRole('dialog',{name:'检查食谱 Family 引用'});
 const shot=async(name:string)=>{if(width===390)await page.screenshot({path:'work/family-global-audit/'+name+'.png',scale:'css'})};
 await expect(action).toBeVisible();await expect(dialog).toHaveCount(0);await action.evaluate(el=>el.scrollIntoView({block:'center'}));await shot('entry');
 await action.tap();await expect(page.getByText('没有需要更新的食谱')).toBeVisible();await shot('empty');await page.reload();await expect(action).toBeVisible();
 await page.evaluate(async()=>{
  const d=await import('/src/domain.ts'),recipe=(await d.recipes.get('bread-0'))!;
  await d.db.ingredientFamilies.update('bread',{name:'早餐面包',memberIds:['slice'] ,inUseIds:[]});
  await d.recipes.update(recipe.id,{name:'隔夜发酵全麦三明治配烤蔬菜',lines:recipe.lines.map(line=>({...line,name:'手工全麦切片面包',quantity:3.3}))});
 });
 await action.tap();await expect(dialog.getByRole('checkbox')).toHaveCount(1);await shot('one-family');
 await dialog.getByRole('button',{name:'取消',exact:true}).tap();
 await page.evaluate(async()=>{
  const d=await import('/src/domain.ts'),recipe=(await d.recipes.get('bread-0'))!,line=recipe.lines[0];
  await d.db.ingredientFamilies.put({...d.stamp(),id:'buns',name:'早餐用的小圆面包和手工汉堡面包',alternateName:'',memberIds:['bun'],inUseIds:[]});
  await d.recipes.update(recipe.id,{lines:[line,{...line,lineId:'other',ingredientId:'bun',name:'手工汉堡面包',unit:'个',quantity:1}]});
 });
 await action.tap();await expect(dialog.getByRole('checkbox')).toHaveCount(2);await shot('multiple');
 await dialog.getByRole('checkbox').first().uncheck();await expect(dialog.getByRole('status')).toHaveText('已选择 1 / 2');await shot('partial');
 await dialog.getByRole('button',{name:'替换 1 条'}).tap();await expect(dialog).toHaveCount(0);
 await action.tap();await expect(dialog.getByRole('checkbox')).toHaveCount(1);
 await dialog.getByRole('button',{name:'取消',exact:true}).tap();
 await page.evaluate(async()=>{
  const d=await import('/src/domain.ts'),recipe=(await d.recipes.get('bread-0'))!,line=recipe.lines[0];
  await d.db.ingredientFamilies.update('buns',{memberIds:['bun','slice']});
  await d.recipes.update(recipe.id,{lines:[...recipe.lines,{...line,lineId:'repeat'},{...line,lineId:'review',unit:'expired'}]});
  await d.recipes.bulkPut(Array.from({length:22},(_,i)=>({...recipe,...d.stamp(),name:'早餐 '+(i+1),lines:[{...line,ingredientId:'bun',name:'手工小圆面包',unit:'个'}]})));
 });
 await action.tap();await expect(dialog.getByRole('checkbox')).toHaveCount(25);
 await expect(dialog.getByText('需核对单位')).toBeVisible();
 await dialog.getByRole('button',{name:/选择目标 Family.*选择 Family/}).first().tap();
 await dialog.getByRole('menuitemradio',{name:'早餐面包',exact:true}).tap();
 await dialog.getByRole('button',{name:'取消全选'}).tap();await expect(dialog.locator('.primary')).toBeDisabled();
 await dialog.getByRole('button',{name:'全选',exact:true}).tap();await expect(dialog.getByRole('status')).toHaveText('已选择 23 / 25');
 const list=dialog.locator('.family-replace-list');
 await list.evaluate(el=>{el.scrollTop=el.scrollHeight});await expect.poll(()=>list.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
 await expect(dialog.locator('.primary')).toBeInViewport();await expect(dialog.getByRole('status')).toBeInViewport();
 expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);await shot('scroll');
 await dialog.locator('.primary').tap();await expect(dialog).toHaveCount(0);await action.tap();
 await expect(dialog.getByRole('checkbox')).toHaveCount(2);
});

for(const width of [320,375,390,430])test('review Family destinations independently within each recipe at '+width,async({page})=>{
 await seed(page,width,1);
 await page.evaluate(async()=>{
  const d=await import('/src/domain.ts'),recipe=(await d.recipes.get('bread-0'))!,base=recipe.lines[0];
  await d.db.settings.put({key:'language',value:'zh'});
  await d.db.ingredientFamilies.update('bread',{name:'面包',memberIds:['slice','bun'],inUseIds:[]});
  await d.recipes.update(recipe.id,{name:'早餐三明治',lines:[
   {...base,lineId:'a',name:'全麦吐司',quantity:3.3},{...base,lineId:'b',ingredientId:'bun',name:'小圆面包',unit:'个',quantity:1}
  ]});
 });
 await page.goto('/more');
 const open=page.getByRole('button',{name:'检查食谱 Family 引用'}),dialog=page.getByRole('dialog',{name:'检查食谱 Family 引用'});
 const shot=async(name:string)=>{if(width===390)await page.screenshot({path:'work/recipe-first-audit/'+name+'.png',scale:'css'})};
 const cancel=dialog.getByRole('button',{name:'取消',exact:true});
 await open.tap();
 const first=dialog.getByRole('region',{name:'早餐三明治',exact:true});
 await expect(first.getByRole('checkbox')).toHaveCount(2);await expect(first.getByRole('button')).toHaveCount(0);
 await shot('unambiguous');await cancel.tap();
 await page.evaluate(async()=>{
  const d=await import('/src/domain.ts');
  await d.db.ingredientFamilies.put({...d.stamp(),id:'baked',name:'烘焙',alternateName:'',memberIds:['bun'],inUseIds:[]});
 });
 await open.tap();await expect(dialog.getByRole('status')).toHaveText('已选择 1 / 2');
 const check=first.getByRole('checkbox',{name:/小圆面包/});
 await expect(check).toBeDisabled();await shot('mixed');
 await first.getByRole('button',{name:/选择目标 Family/}).tap();await shot('menu');await dialog.getByRole('menuitemradio',{name:'面包',exact:true}).tap();
 await expect(check).toBeEnabled();await expect(check).not.toBeChecked();await shot('chosen');
 await check.check();await check.uncheck();await expect(first.getByRole('button',{name:/选择目标 Family/})).toHaveText('面包');await check.check();await first.getByRole('button',{name:/选择目标 Family/}).tap();await expect(dialog.getByRole('menuitemradio',{name:'面包'})).toHaveAttribute('aria-checked','true');await dialog.getByRole('menuitemradio',{name:'烘焙'}).tap();await expect(check).not.toBeChecked();
 await cancel.tap();
 await page.evaluate(async()=>{
  const d=await import('/src/domain.ts'),recipe=(await d.recipes.get('bread-0'))!;
  await d.recipes.put({...recipe,...d.stamp(),id:'bread-1',name:'周末早午餐',lines:[recipe.lines[1]]});
 });
 await open.tap();
 const second=dialog.getByRole('region',{name:'周末早午餐'});
 await expect(first.getByRole('checkbox')).toHaveCount(2);await expect(second.getByRole('checkbox')).toHaveCount(1);await shot('groups');
 await dialog.getByRole('button',{name:'取消全选'}).tap();await expect(dialog.locator('.primary')).toBeDisabled();
 await dialog.getByRole('button',{name:'全选',exact:true}).tap();await expect(dialog.getByRole('status')).toHaveText('已选择 1 / 3');
 await first.getByRole('button',{name:/选择目标 Family/}).tap();await dialog.getByRole('menuitemradio',{name:'面包'}).tap();await second.getByRole('button',{name:/选择目标 Family/}).tap();await dialog.getByRole('menuitemradio',{name:'烘焙'}).tap();
 await expect(dialog.getByRole('status')).toHaveText('已选择 1 / 3');
 await dialog.getByRole('button',{name:'全选',exact:true}).tap();
 await first.getByRole('checkbox',{name:/全麦吐司/}).uncheck();await dialog.getByRole('button',{name:'替换 2 条'}).tap();
 await expect(dialog).toHaveCount(0);
 const lines=await page.evaluate(async()=>{
  const d=await import('/src/domain.ts');return Promise.all(['bread-0','bread-1'].map(async id=>(await d.recipes.get(id))!.lines.at(-1)));
 });
 for(const [i,familyId] of ['bread','baked'].entries())expect(lines[i]).toMatchObject({familyId,lineId:'b',quantity:1,unit:'个',referenceIngredientId:'bun'});
 await open.tap();await expect(dialog.getByRole('checkbox')).toHaveCount(1);await expect(first.getByText('全麦吐司')).toBeVisible();await cancel.tap();
 await page.evaluate(async()=>{
  const d=await import('/src/domain.ts'),recipe=(await d.recipes.get('bread-0'))!,base=recipe.lines[0];
  const milk={...(await d.db.ingredients.get('slice'))!,id:'volume-milk',name:'牛奶',referenceUnit:'mL' as const};
  await d.db.ingredients.put(milk);
  await d.db.ingredientFamilies.update('bread',{memberIds:['slice','bun',milk.id]});
  await d.db.ingredientFamilies.update('baked',{name:'适合早餐三明治与周末早午餐的手工烘焙面包'});
  await d.recipes.bulkPut(Array.from({length:6},(_,i)=>({...recipe,...d.stamp(),name:'第'+(i+1)+'份隔夜发酵全麦面包配烤蔬菜早餐食谱',
   lines:Array.from({length:6},(_,j)=>j===0?{...base,lineId:'milk',ingredientId:milk.id,name:'牛奶',quantity:120,unit:'mL'}:j===2?{...base,lineId:'gram',quantity:100,unit:'g'}:j%2?{...base,lineId:'bun'+j,ingredientId:'bun',name:'手工烘焙的早餐全麦小圆面包',quantity:1,unit:'个'}:{...base,lineId:'slice'+j})})));
 });
 await open.tap();await expect(dialog.getByRole('region')).toHaveCount(7);await expect(dialog.getByRole('checkbox')).toHaveCount(37);
 const list=dialog.locator('.family-replace-list');
 const longRow=list.locator('.family-audit-line').filter({hasText:'手工烘焙的早餐全麦小圆面包'}).first();
 await longRow.getByRole('button').tap();
 await dialog.getByRole('menuitemradio',{name:'适合早餐三明治与周末早午餐的手工烘焙面包'}).tap();
 await expect(longRow.getByRole('checkbox')).not.toBeChecked();
 for(const amount of ['100 g','120 mL','3.3 片']){
  const value=list.locator('.family-replace-amount').filter({hasText:amount}).first();
  await expect(value).toBeVisible();
  expect(await value.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
 }
 await shot('long-names');
 await list.evaluate(el=>{el.scrollTop=el.scrollHeight/2});
 await expect.poll(()=>list.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
 for(const el of [list,dialog])expect(await el.evaluate(e=>e.scrollWidth<=e.clientWidth)).toBe(true);
 await expect(dialog.getByRole('status')).toBeInViewport();await expect(dialog.locator('.primary')).toBeInViewport();await shot('scroll');
});
