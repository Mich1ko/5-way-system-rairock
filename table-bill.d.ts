export function tableBillRevision(orders:any[]):string;
export function calculateTableBill(orders:any[],discount?:any,allocations?:{id:number;qty:number|null}[],taxRate?:number):{entries:any[];subtotal_cents:number;discount_cents:number;tax_cents:number;total_cents:number;paid_cents:number};
