import {reconcileFamilyTags} from './family-tags';
import {validateFamilies,validFamilyLine} from './family-contract';
import {validZeroReference} from './line-nutrition';
import {storageTables, validateStorageBackup, type FoodBatch, type StorageTransaction, type StorageConsumption, type RecipeAllocation, type HistoricalAllocationBasis} from "./food-storage-model";
export const BACKUP_VERSION = 23;
import {validateJournalBackup,COOKING_PREFIX,type IngredientGroup} from './cooking-journal';
import {validMeasuredAt} from './weight-time';
import {normalizeIngredientNutrition} from './ingredient-nutrition';
import {parseToleranceEvents} from './goal-tolerance-model';
import {reconcileIngredientTags} from "./ingredient-tag-data";
import {validConsumptionUnit} from "./consumption-units";
import {validGoalConfig} from "./goal-model";
import type { Table } from "dexie";
import { validLocalDate } from "./routing";
import { validExercisePlan, validExerciseOccurrence } from "./exercise-schedule";
import { remove as removeIngredientRecord,db, stamp, type RecordBase, type Ingredient, localDate } from "./db";
export { db, stamp, localDate };
import { nutritionReference } from "./db";
export type PantryItem = Ingredient & {
  photo?: string;
  labelPhoto?: string;
  aliases?: string[];
  nutritionSource?: "manual" | "package-label-ocr";
  labelRecognition?: {
    text: string;
    confidence: number;
    language: string;
    reviewedAt: string;
    appliedFields?: Nutrient[];
  };
};
export type Nutrient = "calories" | "protein" | "carbs" | "fat";
export const nutrientKeys: Nutrient[] = ["calories", "protein", "carbs", "fat"];
export type Nutrition = Record<Nutrient, number | null>;
export const unknownNutrition = (): Nutrition => ({
  calories: null,
  protein: null,
  carbs: null,
  fat: null,
});
export interface RecipeLine {
  /** Missing source means a legacy Pantry line. Batch sources are explicit snapshots. */
  source?: 'pantry' | 'batch';
  lineId?: string;
  groupId?: string;
  sourceBatchId?: string;
  quantityBasis?: 'g' | 'original-fraction';
  ingredientId: string;
  name: string;
  quantity: number;
  unit: string;
  nutrition: Nutrition;
  zeroQuantityReference?: {quantity:number;nutrition:Nutrition};
}
export interface FamilyLine {
  source:"family";familyId:string;referenceIngredientId?:string;lineId:string;groupId?:string;name:string;quantity:number;unit:string;
  ingredientId?:never;nutrition?:never;zeroQuantityReference?:never;sourceBatchId?:never;quantityBasis?:never;
}
export type TemplateLine=RecipeLine|FamilyLine;
export interface Recipe<L extends TemplateLine=TemplateLine> extends RecordBase {
  ingredientGroups?: IngredientGroup[];
  name: string;
  servings: number;
  lines: L[];
  instructions: string;
  stickyNote: string;
  photo?: string;
  category?: string;
  categoryIds?: string[];
}
export interface FoodLog extends RecordBase {
  photo?: string;
  date: string;
  category: string;
  name: string;
  source: "quick" | "recipe" | "pantry";
  sourceId: string | null;
  quantity: number;
  unit: string;
  nutrition: Nutrition;
  lines: RecipeLine[];
  cookingNote: string;
  estimated?: boolean;
  consumptionPercent?: number;
  baseNutrition?: Nutrition;
  /** Inventory consumption and initial-leftover linkage deliberately have different semantics. */
  storageConsumption?: StorageConsumption;
  recipeAllocations?: RecipeAllocation[];
  historicalAllocationBases?: HistoricalAllocationBasis[];
  leftoverBatchId?: string;
  /** Explicit origin-meal correction that deliberately leaves downstream stock untouched. */
  leftoverInventoryUnchanged?: true;
}
export interface Plan extends RecordBase {
  completed?: boolean;
  date: string;
  kind: "meal" | "activity" | "supplement";
  title: string;
  notes: string;
}
export interface Weight extends RecordBase {
  date: string;
  /** UTC/offset measurement instant; absent only on legacy date-only records. */
  measuredAt?: string;
  kg: number;
  notes?: string;
}
export const recipes = db.table<Recipe>("recipeCards");
export async function putRecipeWithStockReferences(recipe:Recipe) {
  const ids=[...new Set(recipe.lines.flatMap(line=>line.source==='batch'&&line.sourceBatchId?[line.sourceBatchId]:[]))];
  if(!ids.length)return recipes.put(recipe);
  return db.transaction('rw',recipes,db.foodBatches,async()=>{
    for(const batch of await db.foodBatches.bulkGet(ids)){
      if(batch?.mode==='servings'&&!batch.everUsed)await db.foodBatches.update(batch.id,{everUsed:true,revision:batch.revision+1,updatedAt:new Date().toISOString()});
    }
    return recipes.put(recipe);
  });
}
export const foodLogs = db.table<FoodLog>("foodLogs");
export const plans = db.table<Plan>("plans");
export const weights = db.table<Weight>("weights");
export function ingredientNutrition(
  i: PantryItem,
  quantity: number,
  unit: string,
): Nutrition {
  const nutrition=normalizeIngredientNutrition(i);
  const factor=ingredientNutritionFactor(i,quantity,unit);
  return Object.fromEntries(
    nutrientKeys.map((k) => [
      k,
      factor === null || nutrition[k] === null ? null : nutrition[k] * factor,
    ]),
  ) as Nutrition;
}
/** Number of recorded nutrition-reference portions represented by this amount. */
export function ingredientNutritionFactor(i: PantryItem, quantity: number, unit: string): number | null {
  const conversion = i.consumptionUnit;
  if (validConsumptionUnit(conversion) && unit === conversion.name) {
    quantity = quantity * conversion.amount / conversion.quantity;
    unit = conversion.unit;
  }
  const ref = nutritionReference(i);
  const base = i.basis === "100g" ? ref.amount : i.servingGrams;
  const baseUnit = i.basis === "100g" ? ref.unit : (i.servingUnit ?? "g");
  let factor: number | null = null;
  if (Number.isFinite(quantity) && quantity >= 0) {
    if (unit === "serving" && i.basis === "serving") factor = quantity;
    else if (base != null && Number.isFinite(base) && base > 0) {
      if (unit === baseUnit) factor = quantity / base;
      else if (unit === "serving" && (i.servingUnit ?? "g") === baseUnit && i.servingGrams != null && i.servingGrams > 0) factor = quantity * i.servingGrams / base;
    }
  }
  return factor;
}
export function sumNutrition(values: Nutrition[]): Nutrition {
  return Object.fromEntries(
    nutrientKeys.map((k) => [
      k,
      !values.length || values.some((v) => v[k] === null)
        ? null
        : values.reduce((s, v) => s + (v[k] ?? 0), 0),
    ]),
  ) as Nutrition;
}
export function scaleNutrition(value: Nutrition, factor: number): Nutrition {
  return Object.fromEntries(
    nutrientKeys.map((k) => [k, value[k] === null ? null : value[k] * factor]),
  ) as Nutrition;
}
export const toKg = (n: number, unit: string) =>
  unit === "lb" ? n / 2.2046226218 : n;
export const displayWeight = (kg: number, unit: string) =>
  unit === "lb" ? kg * 2.2046226218 : kg;
export const round = (n: number | null) =>
  n === null ? "—" : Number(n.toFixed(1)).toString();
export async function softDelete<T extends RecordBase>(
  table: Table<T>,
  id: string,
) {
  const row = await table.get(id);
  if(row&&table.name==='ingredients'){await removeIngredientRecord(table.db.table(table.name),row);return}
  if (row && table.name === 'foodLogs' && ('storageConsumption' in row || 'recipeAllocations' in row || 'leftoverBatchId' in row)) {
    if (row.deletedAt) return;
    const {FoodStorage} = await import('./food-storage');
    await new FoodStorage(table.db as typeof db).deleteMeal({operationId: 'delete-storage-meal:' + row.id + ':' + row.revision, mealId: row.id, expectedRevision: row.revision});
    return;
  }
  if (row)
    await table.put({
      ...row,
      deletedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      revision: row.revision + 1,
    });
}
export async function exportAll() {
  const tables: Record<string, unknown[]> = {};
  await db.transaction("r", db.tables, async () => {
    for (const table of db.tables) tables[table.name] = await table.toArray();
  });
  for(const name of ['recipeCards','foodLogs'])for(const row of tables[name] as {lines:RecipeLine[]}[])if(row.lines.some(l=>l.quantity===0||l.zeroQuantityReference!==undefined)&&!validLines(row.lines,name==="recipeCards"))throw Error('Invalid zero ingredient snapshot');
  if((tables.foodLogs as FoodLog[]).some(m=>m.lines.some(l=>!validLines([l]))))throw Error("Invalid concrete meal snapshot");
  validateFamilies(tables.ingredientFamilies as import("./db").IngredientFamily[],tables.ingredients as PantryItem[],tables.recipeCards as Recipe[]);
  validateJournalBackup(tables,BACKUP_VERSION);
  const temporarySources=(tables.settings as {key:string;value:string}[]).some(row=>row.key.startsWith(COOKING_PREFIX)&&JSON.parse(row.value).ingredientChanges?.addedLines?.some((a:{line:RecipeLine})=>a.line.source==='batch'));
  if((tables.foodBatches as FoodBatch[]).some(b=>b.stock||b.mode==='servings')||(tables.inventoryTransactions as StorageTransaction[]).some(t=>t.kind==='create'&&t.movements.some(m=>m.batchId===t.targetBatchId&&m.mode==='ratio'))||temporarySources||(tables.recipeCards as Recipe[]).some(r=>r.lines.some(l=>l.source==='batch'))||(tables.foodLogs as FoodLog[]).some(m=>m.historicalAllocationBases!==undefined||m.recipeAllocations!==undefined||m.lines.some(l=>l.quantity===0))||(tables.foodBatches as {ingredients:RecipeLine[]}[]).some(b=>b.ingredients.some(l=>l.quantity===0||l.zeroQuantityReference!==undefined)))validateStorageBackup(tables);
  return {
    app: "BetterLumi",
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    tables,
  };
}
export async function restoreAll(data: unknown) {
  const x = structuredClone(data) as any;
  if (
    x?.app !== "BetterLumi" ||
    ![2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, BACKUP_VERSION].includes(x.version) ||
    !x.tables ||
    typeof x.tables !== "object"
  )
    throw Error("Invalid backup");
  if(x.version<23&&x.tables.recipeCards?.some((r:Recipe)=>r.lines?.some(l=>l.source==='family'&&(l.referenceIngredientId!==undefined||!['g','mL'].includes(l.unit)))))throw Error('Family unit requires Backup 23');
  if(x.version<21 && (x.tables.foodBatches?.some((b:FoodBatch)=>b.mode==='servings'||b.totalServings!==undefined) || x.tables.inventoryTransactions?.some((t:StorageTransaction)=>t.kind==='repartition'||t.movements?.some(m=>m.mode==='servings')))) throw Error('Serving inventory requires Backup 21');
  if(x.version<20&&x.tables.foodLogs?.some((m:FoodLog)=>m.historicalAllocationBases!==undefined))throw Error("Historical allocation basis requires Backup 20");
  if(x.version<18&&x.tables.foodBatches?.some((b: {stock?:unknown})=>b.stock!==undefined))throw Error('Pantry stock requires Backup 18');
  if(x.version<17){if(x.tables.ingredientFamilies?.length)throw Error("Families require Backup 17");x.tables.ingredientFamilies=[];}
  if(x.version<14&&['recipeCards','foodLogs','foodBatches'].some(name=>x.tables[name]?.some((r:any)=>(r.lines??r.ingredients??[]).some((l:any)=>l.quantity===0||l.zeroQuantityReference!==undefined))))throw Error('Zero ingredient quantities require Backup 14');
  if(x.version<11&&(['recipeCards','foodLogs'].some(name=>Array.isArray(x.tables[name])&&x.tables[name].some((r:any)=>r.recipeAllocations!==undefined||r.lines?.some((l:any)=>l.source==='batch')))))throw Error('Stored-food recipes require backup version 11');
  if(x.version<10) {
    if (storageTables.some(name => x.tables[name] !== undefined && (!Array.isArray(x.tables[name]) || x.tables[name].length > 0)) ||
        Array.isArray(x.tables.foodLogs) && x.tables.foodLogs.some((m:any) => m?.storageConsumption !== undefined || m?.leftoverBatchId !== undefined || m?.leftoverInventoryUnchanged !== undefined)) throw Error('Food Storage requires backup version 10');
    for (const name of storageTables) x.tables[name] = [];
  }
  if(x.version<8&&Array.isArray(x.tables.goals)&&x.tables.goals.some((goal:any)=>goal.scope!==undefined))throw Error('Scoped goals require backup version 8');
  if(x.version<9&&Array.isArray(x.tables.goals)&&x.tables.goals.some((goal:any)=>goal.scope==='exercise'))throw Error('Exercise scoped goals require backup version 9');
  if (x.version === 2) {
    x.tables.recipeNotes ??= [];
    x.tables.goals ??= [];
  }
  if (x.version < 4) x.tables.recipeCategories ??= [];
  if (x.version < 5) { x.tables.exercisePlans ??= []; x.tables.exerciseOccurrences ??= []; }
  if(x.version<6)x.tables.ingredientTags??=[];
  for (const table of db.tables) {
    const rows = x.tables[table.name];
    if (!Array.isArray(rows)) throw Error("Missing table");
    const ids = new Set();
    for (const row of rows) {
      if (!row || typeof row !== "object") throw Error("Invalid row");
      const id = table.name === "settings" ? row.key : row.id;
      if (typeof id !== "string" || !id || ids.has(id))
        throw Error("Invalid ID");
      ids.add(id);
      if (table.name === "settings") {
        if (typeof row.value !== "string") throw Error("Invalid preference");
        if(row.key==="goalTolerances")parseToleranceEvents(row.value);
        continue;
      }
      if (
        typeof row.createdAt !== "string" ||
        typeof row.updatedAt !== "string" ||
        !Number.isInteger(row.revision) ||
        row.revision < 1 ||
        !(row.deletedAt === null || typeof row.deletedAt === "string")
      )
        throw Error("Invalid metadata");
      if (
        ["foodLogs", "plans", "weights", "activities", "checks", "exerciseOccurrences"].includes(
          table.name,
        ) &&
        !validLocalDate(row.date)
      )
        throw Error("Invalid date");
      if (table.name === "exercisePlans" && !validExercisePlan(row)) throw Error("Invalid exercise plan");
      if (table.name === "exerciseOccurrences" && !validExerciseOccurrence(row)) throw Error("Invalid exercise occurrence");
      if (table.name === "weights" && (!Number.isFinite(row.kg) || row.kg <= 0 || row.measuredAt!==undefined&&!validMeasuredAt(row.measuredAt)))
        throw Error("Invalid weight");
      if (
        table.name === "plans" &&
        (!["meal", "activity", "supplement"].includes(row.kind) ||
          typeof row.title !== "string" ||
          typeof row.notes !== "string")
      )
        throw Error("Invalid plan");
      if (
        table.name === "recipeCategories" &&
        (typeof row.name !== "string" || !row.name.trim())
      )
        throw Error("Invalid category");
      if (
        table.name === "recipeCards" &&
        row.categoryIds !== undefined &&
        (!Array.isArray(row.categoryIds) ||
          row.categoryIds.some((id: unknown) => typeof id !== "string"))
      )
        throw Error("Invalid category assignments");
      if (
        table.name === "recipeCards" &&
        (!row.name ||
          (row.servings !== undefined && (!Number.isFinite(row.servings) || row.servings <= 0)) ||
          !validLines(row.lines,x.version>=17) ||
          typeof row.stickyNote !== "string" ||
          typeof row.instructions !== "string")
      )
        throw Error("Invalid recipe");
      if (
        table.name === "images" &&
        row.kind === "cover" &&
        (typeof row.original !== "string" ||
          !row.original.startsWith("data:image/") ||
          typeof row.name !== "string" ||
          !Number.isFinite(row.width) ||
          row.width <= 0 ||
          !Number.isFinite(row.height) ||
          row.height <= 0 ||
          !row.crop ||
          !Number.isFinite(row.crop.zoom) ||
          row.crop.zoom < 1 ||
          row.crop.zoom > 6 ||
          !Number.isFinite(row.crop.x) ||
          row.crop.x < 0 ||
          row.crop.x > 1 ||
          !Number.isFinite(row.crop.y) ||
          row.crop.y < 0 ||
          row.crop.y > 1)
      )
        throw Error("Invalid cover image");
      if (
        table.name === "foodLogs" &&
        row.photo !== undefined &&
        typeof row.photo !== "string"
      )
        throw Error("Invalid meal photo");
      if (
        table.name === "foodLogs" &&
        (typeof row.name !== "string" ||
          !["quick", "recipe", "pantry"].includes(row.source) ||
          !["uncategorized", "breakfast", "lunch", "dinner", "snack"].includes(
            row.category,
          ) ||
          !validNutrition(row.nutrition) ||
          !validLines(row.lines) ||
          !Number.isFinite(row.quantity) ||
          row.quantity <= 0 ||
          typeof row.cookingNote !== "string")
      )
        throw Error("Invalid meal");
      if (
        table.name === "foodLogs" &&
        (!(
          row.consumptionPercent === undefined ||
          (typeof row.consumptionPercent === "number" &&
            Number.isFinite(row.consumptionPercent) &&
            row.consumptionPercent >= 0)
        ) ||
          !(
            row.baseNutrition === undefined || validNutrition(row.baseNutrition)
          ))
      )
        throw Error("Invalid consumption");
      if (
        table.name === "ingredients" &&
        (!row.name ||
          !["100g", "serving"].includes(row.basis) ||
          !(row.referenceAmount === undefined || (Number.isFinite(row.referenceAmount) && row.referenceAmount > 0)) ||
          !(row.referenceUnit === undefined || ["g", "mL"].includes(row.referenceUnit)) ||
          !(row.servingUnit === undefined || ["g", "mL"].includes(row.servingUnit)) ||
          !(row.consumptionUnit == null || validConsumptionUnit(row.consumptionUnit)) ||
          !validNutrition(row) ||
          !(
            row.servingGrams === null ||
            (Number.isFinite(row.servingGrams) && row.servingGrams > 0)
          ) ||
          !["nameZh", "brand"].every((k) => typeof row[k] === "string") ||
          !["photo", "labelPhoto"].every(
            (k) =>
              row[k] === undefined ||
              row[k] === "" ||
              (typeof row[k] === "string" &&
                /^data:image\/(png|jpeg|webp);base64,/.test(row[k])),
          ))
      )
        throw Error("Invalid ingredient");
      if (
        table.name === "ingredients" &&
        (!(
          row.aliases === undefined ||
          (Array.isArray(row.aliases) &&
            row.aliases.every((s: unknown) => typeof s === "string"))
        ) ||
          !(
            row.nutritionSource === undefined ||
            ["manual", "package-label-ocr"].includes(row.nutritionSource)
          ) ||
          !(
            row.labelRecognition === undefined ||
            (typeof row.labelRecognition.text === "string" &&
              Number.isFinite(row.labelRecognition.confidence) &&
              row.labelRecognition.confidence >= 0 &&
              row.labelRecognition.confidence <= 100 &&
              typeof row.labelRecognition.language === "string" &&
              typeof row.labelRecognition.reviewedAt === "string")
          ))
      )
        throw Error("Invalid ingredient metadata");
      if (
        table.name === "activities" &&
        (!["walking", "swimming", "badminton", "other"].includes(row.type) ||
          !(row.duration===null||(Number.isFinite(row.duration)&&row.duration>=0)) ||
          !(
            row.distance === null ||
            (Number.isFinite(row.distance) && row.distance >= 0)
          ) ||
          typeof row.notes !== "string")
      )
        throw Error("Invalid activity");
      if (
        table.name === "supplements" &&
        (!row.name ||
          !Number.isFinite(row.dosage) ||
          row.dosage <= 0 ||
          typeof row.unit !== "string" ||
          !["daily", "weekdays", "custom"].includes(row.schedule) ||
          (row.schedule === "custom" &&
            (!Array.isArray(row.days) ||
              !row.days.length ||
              !row.days.every(
                (d: unknown) =>
                  Number.isInteger(d) && Number(d) >= 0 && Number(d) <= 6,
              ))))
      )
        throw Error("Invalid supplement");
      if (
        table.name === "checks" &&
        (!["taken", "skipped", "unconfirmed"].includes(row.status) ||
          typeof row.supplementId !== "string" ||
          row.id !== `${row.supplementId}:${row.date}`)
      )
        throw Error("Invalid checklist");
      if (
        table.name === "recipeNotes" &&
        (typeof row.recipeId !== "string" || typeof row.text !== "string" ||
          row.origin !== undefined && !["recipe", "meal"].includes(row.origin) ||
          row.mealId !== undefined && (typeof row.mealId !== "string" || !row.mealId.trim()) ||
          row.mealDate !== undefined && !validLocalDate(row.mealDate))
      )
        throw Error("Invalid recipe note");
      if (
        table.name === "goals" &&
        (!validLocalDate(row.startDate) ||
          !(
            row.endDate === null ||
            (validLocalDate(row.endDate) && row.endDate >= row.startDate)
          ) ||
          ![
            "calorieMin",
            "calorieMax",
            "exerciseMinutes",
            "exerciseKcal",
          ].every(
            (k) =>
              row[k] === null ||
              (typeof row[k] === "number" &&
                Number.isFinite(row[k]) &&
                row[k] >= 0),
          ) ||
          (row.calorieMin !== null &&
            row.calorieMax !== null &&
            row.calorieMin > row.calorieMax))
      )
        throw Error("Invalid goal");
      if(table.name==="goals"){
        if(x.version<19 && row.nutritionOnly===true && row.nutritionEnabled===false)
          throw Error("Disabled nutrition-only goals require Backup 19");
        if(!validGoalConfig(row))throw Error("Invalid goal configuration");

      }
      if(table.name==="activities"&&(!(row.planOccurrenceId==null||typeof row.planOccurrenceId==="string")||![row.planGenerated,row.planEdited].every(v=>v===undefined||typeof v==="boolean")))throw Error("Invalid activity association");
      if (
        table.name === "activities" &&
        (!(
          row.caloriesBurned == null ||
          (typeof row.caloriesBurned === "number" &&
            Number.isFinite(row.caloriesBurned) &&
            row.caloriesBurned >= 0)
        ) ||
          ![row.trainingTags ?? [], row.bodyParts ?? []].every(
            (v) => Array.isArray(v) && v.every((k) => typeof k === "string"),
          ) ||
          !(row.name === undefined || typeof row.name === "string"))
      )
        throw Error("Invalid activity fields");
      if (
        table.name === "weights" &&
        !(row.notes === undefined || typeof row.notes === "string")
      )
        throw Error("Invalid weight notes");
    }
  }
  validateFamilies(x.tables.ingredientFamilies,x.tables.ingredients,x.tables.recipeCards);
  validateStorageBackup(x.tables);
  validateJournalBackup(x.tables,x.version);
  reconcileIngredientTags(x.tables);
  reconcileFamilyTags(x.tables,x.version);
  await db.transaction("rw", db.tables, async () => {
    for (const table of db.tables) {
      await table.clear();
      await table.bulkPut(x.tables[table.name]);
    }
  });
}
function validNutrition(n: any) {
  return (
    n &&
    nutrientKeys.every(
      (k) =>
        n[k] === null ||
        (typeof n[k] === "number" && Number.isFinite(n[k]) && n[k] >= 0),
    )
  );
}
function validLines(lines: any,template=false) {
  return (
    Array.isArray(lines) &&
    lines.every(
      (l) => l?.source==="family" ? template&&validFamilyLine(l) :
        typeof l.ingredientId === "string" &&
        typeof l.name === "string" &&
        Number.isFinite(l.quantity) &&
        l.quantity >= 0 && (l.zeroQuantityReference===undefined||validZeroReference(l.zeroQuantityReference)) &&
        typeof l.unit === "string" && l.unit.trim().length > 0 && l.unit.length <= 40 &&
        validNutrition(l.nutrition) && (l.source===undefined||l.source==='pantry'||l.source==='batch'&&typeof l.lineId==='string'&&l.lineId.trim()&&typeof l.sourceBatchId==='string'&&l.sourceBatchId.trim()&&l.ingredientId===l.sourceBatchId&&((l.quantityBasis==='g'&&l.unit==='g')||(l.quantityBasis==='original-fraction'&&l.unit==='fraction'))),
    )
  );
}
