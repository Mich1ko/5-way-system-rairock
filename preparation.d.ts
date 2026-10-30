export type PreparationStation = 'kitchen' | 'barista';
export type PreparedItem = { name?: string; category?: string; prep_station?: string | null; sends_to_kitchen?: number; qty?: number };
export const PREP_STATIONS: PreparationStation[];
export function preparationStation(item: PreparedItem): PreparationStation | 'none';
export function stationItems<T extends PreparedItem>(order: {items?: T[]}, station: PreparationStation): T[];
export function completionField(station: PreparationStation): 'kitchen_completed_at' | 'barista_completed_at';
export function versionField(station: PreparationStation): 'kitchen_prep_version' | 'barista_prep_version';
export function ticketRevisionField(station: PreparationStation): 'kitchen_ticket_revision' | 'barista_ticket_revision';
export function stationOpen(order: {status: string; items?: PreparedItem[]; kitchen_completed_at?: string|null; barista_completed_at?: string|null}, station: PreparationStation): boolean;
