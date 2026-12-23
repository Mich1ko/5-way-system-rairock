import { roleFromPath } from '../shared/api';
export type KitchenProgress = { waiting: number; preparing: number; ready: number; total: number; status: 'none' | 'waiting' | 'preparing' | 'partly_ready' | 'ready' };
export const kitchenLabel = (status?: KitchenProgress['status']) => ({ none: 'No preparation items', waiting: 'Waiting', preparing: 'Preparing', partly_ready: 'Partly ready', ready: 'Ready' }[status ?? 'none']);
export type Party = { unpaid_cents?:number; seated_at: string; guests: number; customer_tag: string | null; total_cents: number; kitchen?: KitchenProgress; receipts: { status?:string; id: number; label: string; total_cents: number; created_at: string }[];
  // The table's bill as the till last loaded it, used to bill out without a connection.
  bill?: { orders: any[]; revision: string; taxRate: number; as_of: string } };
export type BillRequest = { at: string; method: "cash" | "card" | "qr"; by?: string | null };
export type DiningTable = { id: number; name: string; seats: number; x: number; y: number; w: number; h: number; kind?: string; group?: { id: number; tables: { id: number; name: string }[] } | null; party: Party | null; bill_request?: BillRequest | null };
export type TableChoice = { id: number; name: string; guests: number; tag: 'vip' | 'repeat' | null; seatedAt: string; takeout?: boolean };
export const money = (cents = 0) => new Intl.NumberFormat('en-PH', {style:'currency',currency:'PHP'}).format(cents/100);
export const time = (date?:string|null) => date ? new Date(date).toLocaleTimeString('en-PH',{timeZone:'Asia/Manila',hour:'numeric',minute:'2-digit'}) : '—';
export async function api<T = any>(url:string, options:{method?:string;body?:unknown}={}):Promise<T>{
 const response=await fetch('/rairock'+url,{method:options.method??'GET',credentials:'same-origin',cache:'no-store',headers:{'X-Rairock-Screen':roleFromPath(),...(options.body?{'Content-Type':'application/json'}:{})},body:options.body?JSON.stringify(options.body):undefined});
 const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error??'Request failed');return data;
}
