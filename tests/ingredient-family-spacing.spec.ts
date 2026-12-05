import {expect,test} from '@playwright/test';

test.use({browserName:'webkit',channel:'',isMobile:true,hasTouch:true});
for(const width of [320,390])test('Family field grows only for selected families at '+width,async({page})=>{
 await page.setViewportSize({width,height:760});
 await page.goto('/pantry');
 await expect(page.locator('.pantry-fab')).toBeVisible();
 await page.evaluate(async()=>{
  const {db,stamp}=await import('/src/domain.ts');
  await db.ingredientFamilies.bulkPut(Array.from({length:6},(_,i)=>({
   ...stamp(),name:'早餐烘焙食材系列 '+i,alternateName:'',memberIds:[],inUseIds:[]
  })));
 });
 await page.locator('.pantry-fab').tap();
 await page.locator('.pantry-add-ingredient').tap();
 const field=page.locator('.ingredient-membership-field'),chips=field.locator('.ingredient-membership-chips');
 const picker=page.locator('.ingredient-family-picker');
 await expect(chips).toHaveCount(0);
 const empty=(await field.boundingBox())!;
 expect(empty.height).toBeLessThanOrEqual(32);
 for(const count of [1,6]){
  await field.locator('.join-family').tap();
  for(let i=0;i<count;i++)await picker.getByRole('checkbox',{name:'早餐烘焙食材系列 '+i}).check();
  await picker.locator('.primary').tap();
  await expect(chips.getByRole('button')).toHaveCount(count);
  const buttons=chips.getByRole('button'),first=(await buttons.first().boundingBox())!;
  const join=(await field.locator('.join-family').boundingBox())!;
  expect(first.y).toBeGreaterThanOrEqual(join.y+join.height-1);
  if(count>1)expect((await buttons.last().boundingBox())!.y).toBeGreaterThan(first.y);
  expect(await field.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
 }
});
