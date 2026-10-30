// Restoran API javoblari (015)
export interface RestTable { id: string; name: string; zone: string; seats: number; sort: number }
export interface HallOrder {
  id: string; number: number; table_id: string | null; guests: number; opened_at: string; note: string;
  waiter_name: string; total: number; ready: number; cooking: number;
}
export interface Hall { tables: RestTable[]; orders: HallOrder[] }
export type ItemStatus = 'new' | 'cooking' | 'ready' | 'served' | 'cancelled';
export interface OrderItem { id: string; product_id: string; name: string; unit: string; qty: number; price: number; note: string; status: ItemStatus; created_at: string }
export interface Order {
  id: string; number: number; table_id: string | null; table_name: string | null; guests: number; note: string;
  status: 'open' | 'paid' | 'cancelled'; opened_at: string; sale_id: string | null; waiter_name: string;
  items: OrderItem[]; service_pct: number;
}
export interface KitchenOrder {
  id: string; number: number; table_name: string | null; opened_at: string;
  items: { id: string; name: string; unit: string; qty: number; note: string; status: ItemStatus; created_at: string }[];
}

export const STATUS_LABEL: Record<ItemStatus, string> = {
  new: 'Navbatda', cooking: 'Tayyorlanmoqda', ready: 'Tayyor', served: 'Berildi', cancelled: 'Bekor',
};
export const minutesSince = (iso: string) => Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
