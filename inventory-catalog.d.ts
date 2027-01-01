export const stockBooks: Record<string, Record<string, string[]>>;
export const renamedStockCategories: Record<string, string>;
export const weighedStock: Record<string, string>;
export const paperLinks: [category: string, dish: string, stock: string][];
export function suggestedUnit(category: string, name: string): string;
export function suggestedKind(category: string, name: string): 'ingredient' | 'portion' | 'supply';
