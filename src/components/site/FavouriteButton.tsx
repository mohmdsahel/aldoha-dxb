import { Heart } from "lucide-react";
import type { MouseEvent } from "react";
import { toast } from "sonner";
import { useFavourites } from "@/lib/favourites";

/**
 * Heart toggle for a product. Stops the click from bubbling so it also works
 * inside a card that is wrapped in a link.
 */
export function FavouriteButton({
  id,
  name,
  className,
}: {
  id: string;
  name: string;
  className?: string;
}) {
  const { isFavourite, toggle } = useFavourites();
  const saved = isFavourite(id);

  const onClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    toggle(id);
    toast.success(saved ? `${name} removed from favourites` : `${name} saved to favourites`);
  };

  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={saved}
      aria-label={saved ? `Remove ${name} from favourites` : `Save ${name} to favourites`}
      title={saved ? "Remove from favourites" : "Save to favourites"}
      className={`inline-flex h-9 w-9 items-center justify-center border border-border bg-background/85 backdrop-blur transition-colors hover:border-primary ${
        saved ? "text-primary" : "text-muted-foreground hover:text-foreground"
      } ${className ?? ""}`}
    >
      <Heart size={16} className={saved ? "fill-primary" : undefined} />
    </button>
  );
}
