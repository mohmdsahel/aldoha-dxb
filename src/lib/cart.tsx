import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Product } from "./shop-data";

export type CartItem = {
  key: string;
  id: string;
  name: string;
  image: string;
  unitPrice: number;
  currency: string;
  qty: number;
  options: Record<string, string>;
};

export type AddToCartInput = {
  product: Product;
  qty: number;
  options: Record<string, string>;
};

type CartContextValue = {
  items: CartItem[];
  count: number;
  subtotal: number;
  addItem: (input: AddToCartInput) => void;
  removeItem: (key: string) => void;
  setQty: (key: string, qty: number) => void;
  clear: () => void;
  ready: boolean;
};

const CartContext = createContext<CartContextValue | null>(null);
const STORAGE_KEY = "aldoha-cart-v1";

const itemKey = (id: string, options: Record<string, string>) => {
  const signature = Object.keys(options)
    .sort()
    .map((name) => `${name}:${options[name]}`)
    .join("|");
  return signature ? `${id}__${signature}` : id;
};

const readStored = (): CartItem[] => {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CartItem[]) : [];
  } catch {
    return [];
  }
};

export function CartProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<CartItem[]>([]);
  const [ready, setReady] = useState(false);
  const hydrated = useRef(false);

  useEffect(() => {
    setItems(readStored());
    setReady(true);
    hydrated.current = true;
  }, []);

  useEffect(() => {
    if (!hydrated.current) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch {
      // Ignore storage failures (private mode, quota) — the cart still works in-session.
    }
  }, [items]);

  const addItem = useCallback(({ product, qty, options }: AddToCartInput) => {
    const key = itemKey(product.id, options);
    setItems((current) => {
      const existing = current.find((item) => item.key === key);
      if (existing) {
        return current.map((item) =>
          item.key === key ? { ...item, qty: Math.min(item.qty + qty, 99) } : item,
        );
      }
      return [
        ...current,
        {
          key,
          id: product.id,
          name: product.name,
          image: product.image,
          unitPrice: product.price,
          currency: product.currency,
          qty,
          options,
        },
      ];
    });
  }, []);

  const removeItem = useCallback((key: string) => {
    setItems((current) => current.filter((item) => item.key !== key));
  }, []);

  const setQty = useCallback((key: string, qty: number) => {
    setItems((current) =>
      current
        .map((item) => (item.key === key ? { ...item, qty: Math.max(0, Math.min(qty, 99)) } : item))
        .filter((item) => item.qty > 0),
    );
  }, []);

  const clear = useCallback(() => setItems([]), []);

  const value = useMemo<CartContextValue>(() => {
    const count = items.reduce((total, item) => total + item.qty, 0);
    const subtotal = items.reduce((total, item) => total + item.qty * item.unitPrice, 0);
    return { items, count, subtotal, addItem, removeItem, setQty, clear, ready };
  }, [items, addItem, removeItem, setQty, clear, ready]);

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart() {
  const context = useContext(CartContext);
  if (!context) throw new Error("useCart must be used within a CartProvider");
  return context;
}
