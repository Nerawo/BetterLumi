import type {Recipe,TemplateLine} from './domain';
import type {RecordBase} from './db';

export type RecipeDraft<L extends TemplateLine=TemplateLine>=Omit<Recipe<L>,keyof RecordBase>;

export function recipeDraft(source:Recipe):RecipeDraft;
export function recipeDraft<L extends TemplateLine>(source:Recipe|undefined,adjustments:Pick<RecipeDraft<L>,'name'|'servings'|'lines'>):RecipeDraft<L>;
export function recipeDraft<L extends TemplateLine>(source?:Recipe,adjustments?:Pick<RecipeDraft<L>,'name'|'servings'|'lines'>):RecipeDraft<L>|RecipeDraft{
 return structuredClone({
  name:source?.name??'',
  servings:source?.servings??1,
  lines:source?.lines??[],
  instructions:source?.instructions??'',
  stickyNote:source?.stickyNote??'',
  ingredientGroups:source?.ingredientGroups,
  category:source?.category,
  categoryIds:source?.categoryIds,
  photo:source?.photo,
  ...adjustments,
 });
}
