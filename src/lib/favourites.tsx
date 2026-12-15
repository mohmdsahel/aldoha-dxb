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

/**
 * Saved products, stored as product ids. Mirrors the cart store: the list lives
 * in localStorage so favourites survive reloads without needing an account, and
 * the UI stays usable in-session if storage is unavailable.
 */
type FavouritesContextValue = {
  ids: string[];
  count: number;
  isFavourite: (id: string) => boolean;
  toggle: (id: string) => void;
  remove: (id: string) => void;
  clear: () => void;
  ready: boolean;
};

const FavouritesContext = createContext<FavouritesContextValue | null>(null);
const STORAGE_KEY = "aldoha-favourites-v1";

const readStored = (): string[] => {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
};

export function FavouritesProvider({ children }: { children: ReactNode }) {
  const [ids, setIds] = useState<string[]>([]);
  const [ready, setReady] = useState(false);
  const hydrated = useRef(false);

  useEffect(() => {
    setIds(readStored());
    setReady(true);
    hydrated.current = true;
  }, []);

  useEffect(() => {
    if (!hydrated.current) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(ids));
    } catch {
      // Ignore storage failures — favourites still work in-session.
    }
  }, [ids]);

  const toggle = useCallback((id: string) => {
    setIds((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id],
    );
  }, []);

  const remove = useCallback((id: string) => {
    setIds((current) => current.filter((value) => value !== id));
  }, []);

  const clear = useCallback(() => setIds([]), []);

  const value = useMemo<FavouritesContextValue>(
    () => ({
      ids,
      count: ids.length,
      isFavourite: (id: string) => ids.includes(id),
      toggle,
      remove,
      clear,
      ready,
    }),
    [ids, toggle, remove, clear, ready],
  );

  return <FavouritesContext.Provider value={value}>{children}</FavouritesContext.Provider>;
}

export function useFavourites() {
  const context = useContext(FavouritesContext);
  if (!context) throw new Error("useFavourites must be used within a FavouritesProvider");
  return context;
}
